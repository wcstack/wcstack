# Upgrading within 4.x
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

**日本語版**: [upgrading-4x.ja.md](./upgrading-4x.ja.md)

This guide is for an app already on a 4.x release that moves to a later 4.x release. Within a major, what semver covers changes only compatibly ([Versioning and breaking changes](../README.md#versioning-and-breaking-changes)). What an upgrade within 4.x changes is what the lint and the console report, behaviours that were defects — a page may have relied on a few of them — and the workarounds the app wrote for those defects. Upgrading from 3.x: read the [3.x → 4.0 migration guide](./migration-v4.md) first.

It comes from the `homeroom` seam app: a class notice board built on 4.2.0 with ten workarounds, each marked in its code, and upgraded two weeks later to 4.10.1 from the CHANGELOG, the release notes, the READMEs and the AI authoring skill ([seam-apps.md](./seam-apps.md)). Changing the versions changed one check: a new lint warning failed `--strict`. Both things that changed were in the CHANGELOG's "Upgrading" sections. The larger part was not: seven of the ten workarounds had become unnecessary, announced under Added or Fixed across five releases, and two of them did harm on 4.10.1 — a skip-link handler cancelled the router's in-page move while every test still passed, and a trick in the test config broke the tests once one of them changed the URL.

## How to upgrade

1. **Change the versions, and nothing else.** Every `@wcstack/*` package moves to the same version: the `<script>` lines and the import map (`https://esm.run/@wcstack/state@4.10.1/auto`, `https://cdn.jsdelivr.net/npm/@wcstack/state@4.10.1/dist/auto.min.js`), an `import()` of a package in your own modules, and `package.json` — `@wcstack/lint`, `@wcstack/testing`, `@wcstack/server` and `@wcstack/typescript` too. Search the project for `@wcstack/` and for the old version string: a line left behind keeps running the old version without a word ([Mixed versions on one page](#mixed-versions-on-one-page)).
2. **Run your checks**: the lint, the unit tests, the browser tests, and the console of your main flows.
3. **Read what changes** in each release between the two versions — the list under each release below, which links to the CHANGELOG entry. Most items are new warnings, in the lint or the console; a few change what a working page does.
4. **Go through your workarounds** against each release's table below. A workaround for a defect a release fixed is dead code at best, and some fight the fix. Remove them one at a time, each with the check that covers it. A test written against the workaround may pass without it for another reason: the `homeroom` skip-link test checked that the URL stayed on the page, which it did with the old handler and without it.

### Keep the tools at the page's version

- `@wcstack/lint` checks a page against the rules and the filter table of its own release. An older lint reports newer syntax as an error — the 4.9 lint calls 4.10.0's time zone argument (`datetime(ja-JP,short,Asia/Tokyo)`) `wcs/filter-arity` — and does not see what a newer one checks. A newer lint finds what an older page already had: 4.10.0's `wcs/live-region-inserted` on a page nobody touched. Lint findings are not covered by semver; they follow what the runtime does (4.4.0).
- The VS Code extension is versioned on its own and carries the lint rules of the release it was built with ([its changelog](../packages/vscode-wcs/CHANGELOG.md)).
- `@wcstack/testing` and `@wcstack/server` move with the page. `mount(html, { resolveModule })` needs `@wcstack/testing` 4.9: an older `mount()` ignores the option, and the test fails with Node's module-loader error (`ERR_UNSUPPORTED_ESM_URL_SCHEME`), which names no version.

### Server rendering

- Deploy `@wcstack/server` and the client of the same minor together. The client compares `<wcs-ssr version>` by major.minor and discards a snapshot of another minor: the page is rendered again on the client.
- Since 4.3.0 `@wcstack/server` depends on `@wcstack/state` at exactly its own version, so the server you pin is the engine that renders.
- Since 4.4.0 a client that cannot plan a newer minor's page fails before it touches it, and the server's HTML stays readable. A client up to 4.3 takes the server's rows away first: serve the client of the server's minor.

### Pinned versions with `integrity`

- A digest covers one version's bytes: change each URL and its `integrity` together. Take the digests from the release — the table in its GitHub Release, or its `sri.json` ([sri.md](./sri.md) §2) — never from the CDN.
- Since 4.7.0 `sri.json` carries every file of `@wcstack/state`'s `dist/split` (`packages["@wcstack/state"].split`), and the release notes the import map `integrity` block. Replace the whole block on every upgrade: the chunk names belong to one build, and a list from another build leaves every chunk unchecked while the page works ([sri.md](./sri.md) §5.1).
- A stale digest blocks the script. The browser's console names the file; nothing from wcstack runs to say so, and a page whose router is blocked shows only its static markup.
- `esm.run` URLs cannot carry `integrity` ([sri.md](./sri.md) §3).

### Mixed versions on one page

All the packages of a release come out together, at one version. Up to 4.10.1, only the split entries' add-ons are checked against their core (below); otherwise nothing on the page says that versions are mixed:

- **One package left on an older version** runs, and what the newer page needs from it may be missing. A 4.8 `@wcstack/upload` does not define `<wcs-upload-header>` (4.9.0): the tag stays a plain element, and the upload goes out without its header.
- **The same package loaded twice in two versions**: the copy evaluated first defines the tags and the other does nothing. An old `<script>` placed before the new one runs the old version.
- **An unpinned line** (`https://esm.run/@wcstack/fetch/auto`) follows npm `latest`, and the URL it redirects to names no version. Copying one into a pinned page mixes versions.
- **The split entries** of `@wcstack/state` refuse an add-on of another copy of the engine since 4.7.0 (`[wcs/feature-foreign]`); a core up to 4.6 accepts it, and the add-on does nothing.
- **A tab left open** keeps what it loaded, and loads the rest — a route's add-on, an autoloaded component, a lazy `import()` — from whatever its URLs name after a deploy. Self-hosted files keep the version in their URL, and the old versions stay on the server ([sri.md](./sri.md) §7).

### Rolling back

- Roll back the same way: every package to the old version together, the lint and the test helpers too, server and client together.
- Code that uses what a newer release added does not work on the older one, and most of it fails without a word: `storage-key` (4.6.0) is not an attribute up to 4.5, so the element has no key and saves nothing; `<wcs-upload-header>` (4.9.0) is a plain element, so the upload has no header; `leaveConfirm` bound to a boolean (4.9.0) asks `confirm("true")` / `confirm("false")`; a time zone third on `date` / `time` / `datetime` (4.10.0) stops the state up to 4.9 (`[wcs/filter-arity]`); a skip link `<a href="#main">` (4.10.0) goes to the home route under `<base href>`. Take back the workarounds with the versions.
- What `<wcs-storage>` saved is read by either version: no 4.x release changed how it stores a value.

## Release by release

Each release lists what a working page sees change, then the workarounds it made unnecessary: the symptom up to the release before, the workaround, and what to do now. The workarounds come from the seam apps ([seam-apps.md](./seam-apps.md)) and the `homeroom` upgrade. The CHANGELOG entry of each release has every change.

### 4.0.1 – 4.0.4

2026-10-12 – 13 — [4.0.1](../CHANGELOG.md#401--2026-10-12), [4.0.2](../CHANGELOG.md#402--2026-10-12), [4.0.3](../CHANGELOG.md#403--2026-10-12), [4.0.4](../CHANGELOG.md#404--2026-10-13)

- `@wcstack/state` (4.0.1): `class:` and `attr:` without a name are refused at load with `[wcs/binding-syntax]`; they did nothing. Write `class.NAME:` / `attr.NAME:`, or `className:`.
- `@wcstack/lint`: `wcs/filter-unknown` is an error (4.0.1); `wcs/input-nested-write` and `wcs/storage-init-seed` are new warnings (4.0.2); `wcs/storage-seed-clobber` covers an accessor pair, `wcs/input-nested-write` covers `<wcs-fetch>`'s `body`, and `wcs/base-href-missing` and `wcs/script-order` see pinned URLs, so a pinned page may meet them for the first time (4.0.3); `wcs/router-outlet-misplaced` is a new warning (4.0.4).
- `@wcstack/router` (4.0.4): a `<wcs-outlet>` the router does not use is warned about, `[wcs/router-outlet-misplaced]`.

No workaround became unnecessary. One README example was wrong: the fetch README's POST bound the form object (`body: newUser`) and sent no body the second time; build a new body in the handler that starts the request (4.0.3).

### 4.1.0

2026-10-13 — [CHANGELOG](../CHANGELOG.md#410--2026-10-13)

- `@wcstack/router`: a guard's redirect replaces the history entry (Back returned to the guarded URL and was redirected again). A `<wcs-guard-handler>` guards the landing route without `guard=""`; the route's `guard` attribute is the redirect for a falsy result (default `/`). Designed redirects are not logged, and guards that keep redirecting each other stop after 10, with an error.
- `@wcstack/router`: `data`, `params`, `route-name` and `search` reach state before a route's content is placed, `path` after it.
- `@wcstack/state`: `$watch` fires for a value an element already had when its binding attached — the router's first params, an open `<wcs-sse>`'s `connected` — once, when the watches start. Whether it fired had depended on how fast the page loaded.
- `@wcstack/state` / `@wcstack/view-transition`: only a pass that changes structure (list rows, an `if` branch) runs in a view transition; one that only updates values is applied at once.
- `@wcstack/fetch`: a `<wcs-fetch-header>` without a `value` attribute is not sent (it was sent empty).
- `@wcstack/signals`: a function under any `on…` key of `h()` is a listener; a lowercase `onclick` ran at render.
- `@wcstack/lint`: `wcs/storage-seed-clobber` reports any literal seed, as an error, and `wcs/on-handler-this` is a new error — `--errors-only` can fail.

| Symptom (up to 4.0.4) | Workaround | Now |
|---|---|---|
| `$watch` did not fire for a value the router or an open `<wcs-sse>` already had at load | the same work in `$connectedCallback` (router-admin, state-collab-board) | Remove the copy: the watch fires once when the watches start. A copy that does what the watch does now runs a second time on load. Since 4.2.0 a root getter over such a value fires too. |
| With `<wcs-view-transition>`, each keystroke in a bound input started a page-wide transition, and the click after it was lost | the tag narrowed to the router (`for="router"`) on pages with forms (router-admin) | Remove the narrowing if it was only for this: value updates are applied at once. |
| No way to ask before leaving unsaved changes | a `navigate` listener of the page's own (router-admin) | `<wcs-router data-wcs="leaveConfirm: …">`, bound to a message while there are unsaved changes (a boolean since 4.9.0). A listener you keep no longer makes the router throw `InvalidStateError` when it cancels a navigation. |
| `<wcs-link>` was active on its exact path only | the section link's mark computed by the page (router-admin) | `<wcs-link match="prefix">`: active on the paths under it too, with `aria-current="true"` there. |
| `value:` on `<wcs-fetch-header>` sent an empty header | the attribute bound instead (`attr.value:`) | `value:` sets it; `null` removes the attribute, and a header without one is not sent. |
| No online / offline output | `online` / `offline` listeners on `window` (state-collab-board) | `<wcs-network data-wcs="offline: offline">`. |

### 4.1.1

2026-10-14 — [CHANGELOG](../CHANGELOG.md#411--2026-10-14)

- `@wcstack/lint` and `@wcstack/typescript` know `<wcs-network>`'s `offline`: 4.1.0's reported it as `wcs/tag-member-unknown`, an error.
- `@wcstack/router`: `navigateUrl` / `replaceUrl` to a page whose guard redirects no longer logs `navigate failed: AbortError`.
- `@wcstack/lint`: `wcs/on-handler-this` also reports an alias of `this` (`const state = this`).

No workaround became unnecessary.

### 4.2.0

2026-10-17 — [CHANGELOG](../CHANGELOG.md#420--2026-10-17)

- `@wcstack/router`: `leaveConfirm` also asks before a navigation that leaves the page and that the page may cancel — a link outside the `basename` (a language switch), to another site, a form submission — where the Navigation API is. Accepted, the browser does not ask again.
- `@wcstack/state`: `$watch` on a root getter fires for a first value an element brought, once when the watches start, with `prev` `undefined`.
- `@wcstack/signals`: an object or array `h()` gives a custom element that is not defined yet is held and assigned once it is defined; it was written as the attribute `[object Object]`.
- `@wcstack/lint`: in-place changes through an alias, `Object.assign` or a `$on` handler's state are errors, under the `wcs/nested-assign` / `wcs/array-*` codes. `wcs/submit-without-prevent`, `wcs/route-bare-mustache`, `wcs/layout-slot-missing` and `wcs/signals-dual-entry` are new warnings, which fail `--strict`. `wcs/getter-untracked-read` reports a getter that reads `location`.
- `@wcstack/router` console: `[wcs/layout-slot-missing]` for a layout template without a default `<slot>`, and `[wcs/router-outlet-misplaced]` for an outlet a layout template brings.

| Symptom (up to 4.1.1) | Workaround | Now |
|---|---|---|
| No filter gave "Oct 13, 2026" or an amount in a currency | `Intl.DateTimeFormat` / `Intl.NumberFormat` formatters in getters (router-admin) | `date(en-US,medium)` (a style second on `date` / `time` / `datetime`) and `currency(JPY)`. The getters still work; plurals stay in getters (`Intl.PluralRules`). |
| signals: an object prop for a custom element defined after `h()` arrived as `[object Object]` | the component's module imported before any `h()` creates it (signals-shop) | Either order works. |

### 4.3.0

2026-10-18 — [CHANGELOG](../CHANGELOG.md#430--2026-10-18)

- `@wcstack/fetch`: a url that went empty and comes back is fetched again (`url` A → `null` → A). A route left and entered again loads its data again.
- `@wcstack/router`: a `<wcs-guard-handler>` guards the `<wcs-route>` it is inside (it guarded the route parsed last), and a route's parent is the `<wcs-route>` it is inside: a route after a sibling route inside an element, or after another route inside a `<wcs-layout>`, gets the path it is written with. A guard outside any route, or without a `<script type="module">`, is reported with `console.error` (`[wcs/guard-handler-ignored]`); one outside but after a route at the same level still guards that route — move it inside.
- `@wcstack/lint`: eight rules are errors — `wcs/tag-member-unknown` (which now covers DOM properties such as `hidden:` on a `wcs-*` tag), `wcs/getter-cycle`, `wcs/index-arity`, `wcs/token-misconfigured`, `wcs/token-undeclared` (for `command.`), `wcs/recursion-unsupported`, `wcs/filter-arg-type` and `wcs/input-nested-write`. `--errors-only` can fail on a page it passed. `wcs/filter-input-type` reports a string given to `lt` / `le` / `gt` / `ge`; `wcs/script-order` is an info.
- The console warns about more: `[wcs/fetch-request-superseded]`, `[wcs/fetch-auto-unsafe]`, `[wcs/infinite-scroll-target]`, `[wcs/command-not-ready]` (`<wcs-ws>`, `<wcs-broadcast>`, `<wcs-worker>`, `<wcs-recorder>`), `[wcs/storage-type-invalid]` and the router's `[wcs/base-href-missing]`.
- SSR: `@wcstack/server` depends on `@wcstack/state` at exactly its own version, and the render waits for a request a binding started, within `timeoutMs` (`[wcs/ssr-pending-timeout]` when it runs out). What a reader typed before hydration is kept, and given back with an `input` and a `change`, so a two-way binding writes it to state.

| Symptom (up to 4.2.0) | Workaround | Now |
|---|---|---|
| A route left and entered again kept its old data, or stayed on "Loading…" after a failure: the same url after an empty one sent nothing | `manual` on the read `<wcs-fetch>`, and a `$watch` on its url that emits a `fetch` command (homeroom) | Remove `manual` from the reads and the watches. Keep the `fetch` command or `trigger` for sending the same url again — a retry, a reload after a save. Keep `manual` on an element that changes data: url observation would send it (`[wcs/fetch-auto-unsafe]`). |
| SSR: a `<wcs-link>` in a `for:` row or an `if:` branch was served empty, and threw `Invalid URL` after hydration | plain `<a data-wcs="attr.href: …">` in rows (ssr-news) | `<wcs-link>` in rows. Plain links keep working. |
| SSR: the render did not wait for a `<wcs-fetch>` whose `url` a binding writes, and served "Loading…" | the data loaded in `$connectedCallback` after waiting for the router (ssr-news) | Let the binding write the url; the render waits for the request. |
| SSR: a `<wcs-state src>` could not be server-rendered | an inline state with a nonce (ssr-news) | `renderToString(html, { resolveModule })`. |
| SSR: a strict `style-src` refused the `style` attribute `<wcs-link>` and `<wcs-head>` wrote on the server | `style-src-attr` in the policy (ssr-news) | Drop it if it was for those two: they write none on the server. `<wcs-fetch>` bootstrapped on the server still writes one. |

### 4.4.0

2026-10-18 — [CHANGELOG](../CHANGELOG.md#440--2026-10-18)

- `@wcstack/lint`: the script rules check a state loaded with `<wcs-state src>`, and `wcs/nested-assign`, `wcs/array-mutation`, `wcs/array-index-assign` and `wcs/on-handler-this` are errors there too. New errors: `wcs/path-readonly`, `wcs/token-undeclared` in the script, `wcs/tag-member-unknown` on a custom element the page defines, `wcs/read-path-missing` with a `stateSchema`. New warnings, which fail `--strict`: `wcs/command-token-unbound`, `wcs/write-path-missing`, `wcs/read-path-missing`, `wcs/getter-untracked-read` on the clock, `wcs/updated-callback-unbound` beside a near path.
- `@wcstack/lint`: a state with a top-level spread (`export default { ...defaults(), … }`) has its paths checked only against a `stateSchema`; without one, a `wcs/path-dynamic-unknown` info says so.
- `@wcstack/state` console (the diagnostics add-on, in `/auto` and `.`): `[wcs/read-path-missing]`, `[wcs/post-update-path-missing]`, `[wcs/write-path-missing]`, `[wcs/command-token-unbound]` (a token emitted on purpose while nothing subscribes warns too) and `[wcs/delegated-current-target]`.
- `@wcstack/typescript`: `wcs-schema` writes an open schema for a spread it cannot list; `wcs-schema check` reports the difference.
- SSR: deploy server and client 4.4 together.

| Symptom (up to 4.3.0) | Workaround | Now |
|---|---|---|
| A state with a top-level spread made every key it brings a false `wcs/binding-path-missing`; `wcs-schema` ran out of stack on it | a `stateSchema` written by hand (the tax return draft) | Without a schema those paths are not checked, and the lint says so once. To keep them checked, keep a schema — derived with `wcs-schema` from the state's JSDoc or TypeScript types instead of by hand. |

### 4.5.0

2026-10-20 — [CHANGELOG](../CHANGELOG.md#450--2026-10-20)

- I/O nodes: a disconnect dispatches the resets it makes — `loading: false`, `<wcs-camera>` `active`, `<wcs-recorder>` `recording` / `paused`, `<wcs-speak>` and `<wcs-listen>` state, `<wcs-ws>` `connected` / `loading` / `readyState`, `<wcs-broadcast>` and `<wcs-worker>` `error` ([timing-and-firing-contract.md](./timing-and-firing-contract.md) §22).
- `@wcstack/camera`: a recording interrupted by a disconnect arrives as a clip; without `mime-type`, `mimeType` and the clip carry the type recording started with.
- `"unsupported"` where `"granted"` or `"denied"` was: on an insecure origin and for a feature a Permissions-Policy turns off, from `<wcs-permission>` and the acquirers' `permission`; their `errorInfo` is `capability-missing`. `<wcs-geo>`'s `errorInfo` for a missing Geolocation API is `capability-missing` (it was `position-unavailable`).
- The console warns about more: `[wcs/command-not-ready]` for a refused `<wcs-upload>`, a `<wcs-fetch>` `trigger` without a url and a `notify()` without the permission; `[wcs/storage-unserializable]`, `[wcs/speech-echo]`, `[wcs/camera-keep-alive-missing]`.
- `@wcstack/lint`: `wcs/handle-bound-as-value` is a new warning, which fails `--strict`.
- SSR: deploy server and client 4.5 together.

| Symptom (up to 4.4.0) | Workaround | Now |
|---|---|---|
| A route left with `<wcs-camera>` / `<wcs-recorder>` in it left the page saying the camera was on | a `$watch` on `routeName` that wrote `active`, `recording` and the like back to `false` (state-field-report) | Remove it: the elements publish what a disconnect changes. |
| A Permissions-Policy or an insecure origin looked like the user's refusal | the page read `document.permissionsPolicy` and `isSecureContext` itself (state-field-report) | `permission` is `"unsupported"`; an attempt fails with `errorInfo` `capability-missing` and the reason in `error`. |
| A clip recorded without `mime-type` had no type | a forced `mime-type="video/webm"` and a fallback type for the uploaded `File` (state-field-report) | Leave `mime-type` out; the clip's `Blob` carries the type. |
| The camera preview lost its layout under a `style-src` without `'unsafe-inline'` | `wcs-camera::part(video)` rules that redid it (state-field-report) | Remove them if they only redo the layout: the styles are a constructed stylesheet. |
| A getter that maps a module constant (`PERMS.map(…)`) made its rows false `wcs/binding-path-missing` | a `stateSchema` generated only to silence them (state-field-report) | Not needed for that; keep a schema if you want the paths checked against types. |

### 4.6.0

2026-10-24 — [CHANGELOG](../CHANGELOG.md#460--2026-10-24)

- `@wcstack/upload`: an automatic `<wcs-upload>` given its `files` before its `url` uploads them when the url arrives. A page that set the files first on purpose, expecting nothing to be sent, now uploads.
- The console warns about more: `[wcs/post-uncloneable]`, `[wcs/input-as-attribute]` (every I/O node), `[wcs/fetch-helper-undefined]`, `[wcs/command-not-ready]` for a `<wcs-storage>` without a key.
- `@wcstack/lint`: `.js`, `.ts`, `.jsx`, `.tsx`, `.vue` and `.svelte` files are not read, and are named after the counts (`not read:`); a page with nothing to check is named too. The exit code is unchanged.
- `exports["./auto"]` is an object in every package (`{ types, import }`; `default` in `wcstack`); a script that read it as a string reads `.import`.
- SSR: deploy server and client 4.6 together.

| Symptom (up to 4.5.0) | Workaround | Now |
|---|---|---|
| React and Vue keep `key`, so `<wcs-storage key="…">` gave an element with no key | `el.key = …` in a ref (fw-inventory) | `storage-key="…"` in the markup. A rollback to 4.5 makes it an unknown attribute: nothing is saved. |
| React 19 applies props in the order written: `<wcs-upload files={files} url="…">` sent nothing | `url` written before `files` (fw-inventory) | Either order works. |
| `import("@wcstack/sse/auto")` failed type-checking (`TS7016`) | a declaration of your own, or a `// @ts-expect-error` | Remove it: every `./auto` has `dist/auto.d.ts`. A `@ts-expect-error` left there is itself an error (TS2578). |

### 4.6.1 and 4.6.2

2026-10-24 — [4.6.1](../CHANGELOG.md#461--2026-10-24), [4.6.2](../CHANGELOG.md#462--2026-10-24)

- `@wcstack/typescript` (4.6.1): the peer is `typescript >=5.0 <7`, so a project on TypeScript 7 cannot install it without `--force`; keep `typescript@6`.
- `wcs-tsc` and the VS Code extension (4.6.2) check a getter body that reads `this`: a page that passed may report errors inside its getters.

No workaround became unnecessary.

### 4.7.0

2026-10-25 — [CHANGELOG](../CHANGELOG.md#470--2026-10-25)

- `@wcstack/state`: the errors the engine reports go through `reportError()` instead of `console.error`: `window.onerror` and an `error` listener receive them, the console shows them as uncaught errors, and Playwright's `pageerror` sees them. Under happy-dom, Node and `@wcstack/server` nothing changes.
- `@wcstack/state`: an add-on of another copy of the engine fails the state (`[wcs/feature-foreign]`).
- `@wcstack/state` (`formats`): `date`, `time`, `datetime`, `ymd` and `hms` render nothing for `undefined` / `null`.
- `@wcstack/router`: a `<wcs-guard-handler>` without a `<script type="module">` closes its route — every navigation into it goes to the `guard` path (default `/`). A bundler that processes the HTML (Vite) takes such scripts out.
- `@wcstack/router`: a reload the page asks for (`location.reload()`, `history.go(0)`, `navigation.reload()`) reloads the document.
- `@wcstack/lint`: `wcs/state-src-unread` (info) for a `<wcs-state src>` it cannot read.

| Symptom (up to 4.6.2) | Workaround | Now |
|---|---|---|
| `location.reload()` did nothing under the router | the router taken out of the page before the reload (prod-booking) | Call `location.reload()`. |
| A custom element outside every `@components/` namespace — another library's tag, or a `<wcs-state>` / `<wcs-link>` not defined yet — stopped autoloading with `No matching namespace found`; on the first scan none of the page's components loaded | the autoloader's script placed last, or `<wcs-autoloader>` added once `<wcs-state>` was defined (prod-booking, homeroom) | Place the autoloader where you like. Up to 4.6 the error also meant that no component loaded at all. |
| A date filter failed on a date that arrives later (`null` first) | an `if:` around the date binding (prod-booking) | Remove it: an absent value renders nothing. A value of another type is still refused. |
| The engine's errors went to `console.error` only: an error reporter on `window.onerror` heard none, not even a page that failed to initialize | a `console.error` wrapper, an `$errorCallback` that calls `reportError()`, a hook on `connectedCallbackPromise` (homeroom, prod-booking) | Remove them: every error the engine reports reaches `reportError()`. **An `$errorCallback` takes binding failures away from it**: with one, a failed binding goes to the callback only. One that writes the message into state — the shape the 4.2 skill taught — leaves the error reporter blind to binding failures. Keep it only if it calls `reportError(error)` too. A `console.error` wrapper no longer sees the engine's errors. |
| The split entries had no published digests | an import map `integrity` list computed by hand from the npm tarball | Copy the block from the release notes, or take it from `sri.json`. |

### 4.8.0

2026-10-26 — [CHANGELOG](../CHANGELOG.md#480--2026-10-26)

- I/O nodes: the work an element starts when it is connected begins one microtask later, with its inputs as they are then ([timing-and-firing-contract.md](./timing-and-firing-contract.md) §23), in 17 packages. Code that appends an element and reads its state in the same task (`readyState`, `running`, a timer's `immediate` tick) awaits a microtask.
- `@wcstack/websocket`: an open `<wcs-ws>` closes on a `pagehide` that may put the page in the back/forward cache, and reconnects when it comes back. What arrived meanwhile is not replayed: resync on `connected`.
- I/O nodes: `[wcs/command-not-ready]` is said once per outage, not once per element; a test that counts `console.warn` may see more. `<wcs-idle>`'s `start()` without the permission says it too.

| Symptom (up to 4.7.0) | Workaround | Now |
|---|---|---|
| A connection that died without being closed (sleep, NAT, a proxy) kept `connected: true` | a watchdog of the page's own: the time of the last message, pings, a close and a reopen after a silence (shift-desk) | `stale-after="<ms>"` on `<wcs-sse>` / `<wcs-ws>`. The server still has to send something more often than that. |
| An open `<wcs-ws>` kept the page out of the back/forward cache | the socket closed in `pagehide` and opened again in `pageshow` (shift-desk) | Remove it: the element does both. |
| A bound child of `<wcs-head>` (a bound `<title>`) left nodes behind on every navigation | a static `<title>`, and `document.title` set from a `$watch` (shift-desk) | Bind the `<title>` in `<wcs-head>` again. |

Two README examples were wrong: the notification and speech READMEs used a `debounce` filter, which does not exist and fails the state (`[wcs/filter-unknown]`) — use `<wcs-debounce>`; the idle README's quick start bound the output `active` with a seed and showed "Away" on every load — bind `userState`.

### 4.9.0

2026-10-28 — [CHANGELOG](../CHANGELOG.md#490--2026-10-28)

- `@wcstack/lint`: `wcs/getter-untracked-read` is an error where a binding on the page writes the path the getter reads (`this.monthFetch.value` under `...: monthFetch`) — `--errors-only` can fail. Read the path itself (`this["monthFetch.value"]`).
- `@wcstack/testing`: `mount()` rejects a `<wcs-state>` with nothing to load; it waited for ever.
- `@wcstack/router`: `leaveConfirm` with a boolean — `true` asks with an English default message, `false` asks nothing (it asked "true" and "false").
- `@wcstack/state` console: `[wcs/on-handler-this]` and `[wcs/second-root]`.

| Symptom (up to 4.8.0) | Workaround | Now |
|---|---|---|
| `<wcs-upload>` could send no request header, so an API that wants a token was out of its reach | `UploadCore` imported from the CDN and driven from state (family-ledger, homeroom) | `<wcs-upload-header name="Authorization" data-wcs="value: authHeader">` inside `<wcs-upload>`, with the upload package at the page's version: an older one leaves the tag a plain element, and the upload goes out without the header. |
| An SSE stream the browser gave up on (an HTTP error, `CLOSED`) stayed closed | a timer that waited and reopened it on `errorInfo.recoverable === false` (state-collab-board, shift-desk, family-ledger) | `auto-reconnect` (`reconnect-interval`, `max-reconnects`). Keep the catch-up on `connected`. It refreshes no token in the url. |
| A second `DELETE` answered `204` fired nothing on `status` (the same value) | the end of a request told by `loading` going `true` → `false` (family-ledger) | The response event, `eventToken.value` + `$on` (`detail` `{ value, status, objectURL }`, for every response), as the fetch README says since 4.9. The `loading` edge still works. |
| `mount()` could not load a `<wcs-state src>` (`ERR_UNSUPPORTED_ESM_URL_SCHEME`), and the module's object was shared between mounts | a copy of the state in an inline script (family-ledger), a `file:` document URL in the test config, a fresh `src="./state.js?v=n"` per mount (homeroom) | `mount(html, { resolveModule })`: it maps the URL to the file and imports the module anew for each mount. **A `file:` document URL does harm** once a test changes the document URL (`history.replaceState`): the next tests resolve `src` against that URL and fail to load the state. |
| Rows assigned with `map` in a method, and keys of an object literal assigned to a key seeded `{}`, were false `wcs/binding-path-missing` | a JSDoc `@type` (family-ledger), every key written out in the seed (homeroom) | Not needed for those. A spread inside the literal (`{ ...EMPTY }`) is still not followed: keep the JSDoc or the written-out seed there. |

### 4.10.0

2026-10-30 — [CHANGELOG](../CHANGELOG.md#4100--2026-10-30)

- `@wcstack/state`: with `<wcs-view-transition>`, `$watch` and the `$stream` restart run after the bindings the transition applies (bindings → `$renderedCallback` → `$watch` → `$stream` restart, as without the tag), and what they write is applied in the same transition. Up to 4.9 `$watch` ran first under the tag.
- `@wcstack/router`: a `<wcs-link>` whose `to` has a query is `active` / `aria-current="page"` only on that query. A `to` without a query is unchanged.
- `@wcstack/router`: a link to a bare fragment (`href="#main"`, `href="#"`) stays on the current page and focuses its target; under `<base href>` it navigated to its route. A page that relied on `href="#"` to go home links to it (`<wcs-link to="/">`).
- `@wcstack/state`: a lone argument with a `/`, or `UTC`, is a time zone in `date` / `time` / `datetime`, which take 0–3 arguments; the lint's `wcs/filter-arity` follows.
- `@wcstack/lint`: `wcs/live-region-inserted` is a new warning, which fails `--strict`: a status region inserted together with its text, which a screen reader does not announce.

| Symptom (up to 4.9.0) | Workaround | Now |
|---|---|---|
| With `<wcs-view-transition>`, a login that navigated from a `$watch` came back to the login form, and a `$watch` moved the focus before the field was marked invalid | the navigation and the focus moved to `$renderedCallback` (city-library) | Back in `$watch`. |
| A skip link `<a href="#main">` under `<base href>` took the reader to the home route | an `onclick#prevent:` handler that focuses `#main` (homeroom), or an `href` built from the router's path (city-library) | A plain `<a href="#main">`. **Keeping the `#prevent` handler does harm**: it cancels the router's in-page move, so the URL gets no `#main` and no history entry is made, while the focus still moves and a test of the focus passes. |
| A `<wcs-link match="…">` inside an `if:` / `for:` template reported an uncaught `wcs-link is not connected to a router.` as state built the template's content | the header kept out of the template, shown with `hidden:` (homeroom) | Put it back in the `if:` template. |
| A `<wcs-link>` with a query (a pager, a tab) was the current page everywhere | plain `<a>` with `attr.aria-current:` and `class.…:` bindings (homeroom, city-library) | `<wcs-link>` for links with a query; since 4.10.1 one is current only on an equal query, and `match="prefix"` marks one with more parameters `"true"`. A `to` without a query still compares the path only, so an "All" tab or a page-1 link without parameters stays a plain `<a>` if it must not be current on the other queries. |
| `date` / `time` / `datetime` formatted in the reader's time zone | `Intl.DateTimeFormat(…, { timeZone })` formatters in getters (city-library) | The zone third: `time(ja-JP,short,Asia/Tokyo)`. Not with the 4.9 lint or state: the lint calls it `wcs/filter-arity`, and the state stops. |
| The diagnostics add-on warned `[wcs/binding-path-missing]` for a key under the router's `searchParams` (`if: query.next`) and for keys under an empty `{}` seed filled later | a getter that read `this["query.next"]` (city-library); a seed with every key written out (family-ledger) | `if: query.next`, and a `{}` seed. |
| The lint could not read a root-absolute `<wcs-state src>` under a non-root `<base>` | the page placed so that a relative `src` reached the state (`public/site/index.html` with `src="../app.js"`, city-library) | `src="/app.js"`, and `wcs-validate --root=public`. |

### 4.10.1

2026-10-31 — [CHANGELOG](../CHANGELOG.md#4101--2026-10-31)

- `@wcstack/router`: a `<wcs-link>` whose `to` has a query is `aria-current="page"` only when the URL's query equals `to`'s; add `match="prefix"` to keep the mark, as `aria-current="true"`, where the URL has more parameters.
- `@wcstack/view-transition`: no transition is started before the page has drawn its first frame. A test that counts `document.startViewTransition` calls right after load waits for a frame first.
- `@wcstack/router` (documented): with `<wcs-view-transition>`, `path` comes a frame after `data`, `params`, `routeName` and `searchParams`. Code that runs in that frame for another reason (a response, a timer) reads `routeName` / `params` / `searchParams` or `location`, not `path`.

No workaround became unnecessary.

### 4.11.0

2026-11-01 — [CHANGELOG](../CHANGELOG.md#4110--2026-11-01)

- `@wcstack/state`: the diagnostics add-on warns `[wcs/element-undefined]` about a bound custom element still not defined 5 s after the page was ready, once per tag, and `[wcs/binding-type-expectation]` about a `for:` over a value that is neither an array nor null.
- Every package: a second copy of a package at another version warns once, `[wcs/package-twice]`; the copy evaluated first still runs. Load each package once, every wcstack line at one version.
- `@wcstack/lint`: `wcs/tag-package-missing` (a `wcs-*` tag whose package the page never loads) and `wcs/lint-version-behind` (the page pins a newer minor than the lint) are new warnings, which fail `--strict`.
- `@wcstack/router`: a `to` that ends with `?` — `to="/notices?"`, and the query-only `to="?"` — is the current page only where the URL has no query. Up to 4.10 it compared the pathname only.
- `@wcstack/testing`: `mount()`, `fire()` and `installDom()` throw on an option they do not have. `fire(el, "keydown", { key: "Enter" })` never set the key; dispatch a `KeyboardEvent` yourself.
- `@wcstack/websocket`: a `<wcs-ws>` removed while it connects closes the socket once it opens, and the browser logs nothing.
- `@wcstack/server`: `happy-dom` ^21.0.4, without its high advisories.

| Symptom (up to 4.10.1) | Workaround | Now |
|---|---|---|
| The lint did not follow a spread inside an object literal and reported `wcs/binding-path-missing` for every key under it (`draft: { ...EMPTY_DRAFT }`) | literal seeds with every key written out (homeroom) | `{ ...EMPTY_DRAFT }`. |
| A `<wcs-ws>` removed while it connected made Chromium log "WebSocket is closed before the connection is established." | the `<wcs-ws>` at page level, closed from state once open (homeroom) | Back in the route. |
| An "All" tab or a page-1 link without parameters (`to="/notices"`) was the current page on every query | plain `<a>` with its own `aria-current` (homeroom's pager) | `to="/notices?"`, the current page only where the URL has no query. Over a paged list, an "All" tab needs 4.12's `query-keys`. |

### 4.11.2

2026-11-01 — [CHANGELOG](../CHANGELOG.md#4112--2026-11-01). 4.11.1 reached npm for two packages only and was skipped.

- `@wcstack/router`: a route swap is compared with the routes on screen when it is applied. Under `<wcs-view-transition>`, a Forward within a frame of a Back left the Back's page on screen under the Forward's URL.
- `@wcstack/router`: a navigation overtaken while its guard runs — a link clicked while a loader fetches — places nothing and redirects nowhere. Up to 4.11.0 both routes were shown under the second one's URL, and a guard that refused redirected after the reader had gone elsewhere.

| Symptom (up to 4.11.0) | Workaround | Now |
|---|---|---|
| Under `<wcs-view-transition>`, Back then Forward at once left the Back's page on screen | a test that waits for the page Back went to before it presses Forward (homeroom's spec) | Forward at once. |

### 4.12.0

2026-11-01 — [CHANGELOG](../CHANGELOG.md#4120--2026-11-01)

- `@wcstack/router`: `<wcs-link query-keys>` names the query keys a link compares. With it, the link is also current, `aria-current="true"`, where the URL's query has the same values for those keys. A link without it is unchanged.

| Symptom (up to 4.11.2) | Workaround | Now |
|---|---|---|
| Over a paged list, an "All" tab `to="/notices?"` was current on page 1 only, and with `match="prefix"` on every category | plain `<a>` tabs with `attr.aria-current:` from state (homeroom) | `<wcs-link to="/notices?" query-keys="cat">` and `<wcs-link to="/notices?cat=event" query-keys="cat">`: each is current on every page of its category, one at a time. |

### 4.13.0

2026-11-02 — [CHANGELOG](../CHANGELOG.md#4130--2026-11-02)

- `@wcstack/state`: a swap of two rows renders faster. The DOM, and the rows a swap moves, are those of 4.12.0.

No workaround became unnecessary.

### 4.14.0

2026-11-02 — [CHANGELOG](../CHANGELOG.md#4140--2026-11-02)

- `@wcstack/state`: where the browser has `moveBefore()` (Chromium 133+, Firefox 144+), a row a reorder moves keeps its focus, its iframe's page and its running CSS animations, as in 3.x. A focused input stays focused when its row moves (Chromium fired `blur` and `focusout`, Firefox dropped the focus without an event), and a custom element whose class defines `connectedMoveCallback` gets that instead of `disconnectedCallback` and `connectedCallback`.

No workaround became unnecessary.

### 4.15.0

2026-11-03 — [CHANGELOG](../CHANGELOG.md#4150--2026-11-03)

- `@wcstack/fetch`, `upload`, `credential`, `eyedropper`, `contacts`, `share`: a page left open no longer keeps a record of every request it has finished (100,000 entries after 100,000 fetches).
- `@wcstack/router`: a page without `@wcstack/state` no longer keeps every route it has shown (and `<wcs-head>` every clone) for a binder that never comes.
- `@wcstack/lint`: `wcs/link-query-key-ignored` (a `<wcs-link>` whose `query-keys` names none of the keys its `to` sets) is a new warning, which fails `--strict`.

No workaround became unnecessary.

### 4.16.0

2026-11-04 — [CHANGELOG](../CHANGELOG.md#4160--2026-11-04)

- `@wcstack/state`: `$update(path, indexes, fn)` changes one address from its current value: one index per `*`, `fn(current, ...indexes)` run at that row, an index past the end throws before `fn` runs (state README, "`$update`").
- `@wcstack/state`: a `$setAll` mapper runs at the row it writes. Called from a row's event handler, `this.$1` and a relative path inside it read the written row, not the clicked one; a mapper that meant the clicked row reads its values into a variable before the call.
- `@wcstack/lint`: `wcs/write-path-missing` warns about a nested path a script writes (`this["items.*.nmae"] = …`, `$setAll` / `$update`), and `wcs/read-path-missing` reads `` this[`items.${i}.nmae`] `` — both warnings, which fail `--strict`.

A workaround became unnecessary: a `$setAll` mapper read another field of its own row with `$resolve(path, [i])`; `this["items.*.price"]` inside it is that row's now.

### 4.17.0

2026-11-07 — [CHANGELOG](../CHANGELOG.md#4170--2026-11-07)

- `@wcstack/lint`: `wcs/getter-write`, `wcs/path-readonly` on a script's write of a getter without a setter, and `wcs/setter-cycle` on a setter that writes its own path are errors — the runtime throws on each where it runs, so a page they report was already broken there. `wcs/setter-cycle` on setters that write each other and `wcs/setter-unobserved` are warnings, which fail `--strict`.
- `@wcstack/state` console: `[wcs/getter-write]` names the path and the getter where it said `This state is readonly.`; `[wcs/setter-cycle]` throws where setters overflowed the stack; `[wcs/setter-unobserved]` and `[wcs/input-undefined]` warn once; `#2` and `#38` carry the lint's code (`#38` names the tag). A test that matched the old sentences matches the new ones.
- `@wcstack/audio`: the limiter is a ceiling at -6 dBFS and `volume` is clamped to [0, 1], so a loud patch plays quieter (the README's 8-voice patch about 10 dB for one note, a patch under -18 dBFS about 1.75 dB) — raise the gains inside the patch. The `AudioContext` is created at the first gesture: a test that expected it before any gesture clicks first or calls `resume()`. A rebuild that cuts sounding voices warns `[wcs/audio-voices-cut]`.
- `@wcstack/midi`: a disconnect (a route left) and `close()` publish `devices: []`; an element put back requests again while the permission is still granted; where Web MIDI is absent, `permission` is `unsupported` from the connect.

Workarounds became unnecessary: a getter's row type written as `@returns` instead of `@type`, rows rewritten from `Array.from(…)` / `[...Array(n).keys()].map(…)` into a `.map` over a constant, and a namespace import's constant imported again by name — each only to quiet a false `wcs/binding-path-missing` or `wcs/path-dynamic-unknown`; and a page that requested MIDI again on every entry into a route.

### 4.18.0

2026-11-08 — [CHANGELOG](../CHANGELOG.md#4180--2026-11-08)

- `@wcstack/signals`: when an owner is disposed, `h()` removes its listeners only from elements still in the document; an element that has left it (a removed `For` row, a replaced subtree, a disconnected `SignalsElement`'s content) keeps them and is collected with them. A test that counted `removeEventListener` after removing rows sees none; a script that keeps such an element and dispatches an event to it still calls the handler. A reactive child whose value is text has no anchor comment beside it, so a test that counted `childNodes` sees one node fewer.
- `@wcstack/audio`: a graph that waited for the first gesture is built once that gesture ends — after the click — not inside its `pointerdown`; `noteOn()` and `resume()` still build it at once. A test that read a root's context right after a click that played nothing waits for it.

Workarounds became unnecessary: on 4.17.0, a "press to start the sound" hint bound to `running` kept out of the layout, or hidden only after the click, so that the page's first click reached what was clicked.

### 4.19.0

2026-11-08 — [CHANGELOG](../CHANGELOG.md#4190--2026-11-08)

- `@wcstack/signals`: nothing changes for a page that does not call the new `delegateEvents()` (opt-in event delegation). A page that calls it should know that a delegated handler runs when the event reaches the document — after the listeners of the elements in between — and not for an element outside the document, so a test that calls `el.click()` on an element it never attached sees no call (signals README, "Event delegation").

No workaround became unnecessary.

### 4.20.0

2026-11-09 — [CHANGELOG](../CHANGELOG.md#4200--2026-11-09)

- `@wcstack/state`: each `<wcs-state src="x.js">` naming one module evaluates it — the first one in a document gets the module the page's other scripts import, as before, and a later one imports it under another fragment (`x.js#2`), so the module's top-level code runs once more for each. A DCC's or a component's instances no longer share one state object. Keep side effects out of a state module's top level.
- `@wcstack/state`: `toFixed`, `round`, `floor`, `ceil`, `percent`, `locale` and `currency` pass `undefined` / `null` through; a test that expected `requires a number value` for an absent value gets the absent value.
- `@wcstack/state`: the binder (`globalThis[Symbol.for("wcstack.binder")]`) is version 2 in the full entries and has `release(subtree)` (the release add-on); a `/core` page installs `@wcstack/state/features/release` for it. A caller that compared `version === 1` reads it as the protocol says: every version from 1 on is compatible.
- `@wcstack/state` console: `[wcs/inserted-unbound]` and `[wcs/rendered-copy]` are new warnings, and `#43` names the `blob:` base when an inline state's import does not resolve.
- `@wcstack/lint`: `wcs/link-router-missing` and a `{{ }}` or comment binding in the document's `<head>` (`wcs/template-syntax`) are warnings, which fail `--strict`; `wcs/state-absent` is an info. Under `enableMustache: false` nothing about `{{ }}` is reported, and the info on every comment binding is gone. A JSDoc `Record<string, T>` on a getter or key leaves the paths below it unchecked — and counts as an object for `wcs/type-annotation`, so `@type {Record<string, number>}` over a `null` seed warns as `{a: number}` does.

Workarounds became unnecessary: a state module exported as a factory and built in an inline module (with an import map entry for the factory) so that each page or instance got a fresh state; no volumes on a page htmx swaps; `|coalesce(0)` in front of `locale` where the value can be absent; a generated `stateSchema` written only so that a getter's `Record<string, T>` paths stayed quiet; a script that listed the files for `wcs-validate` because npm scripts on Windows pass a pattern through.

### 4.21.0

2026-11-10 — [CHANGELOG](../CHANGELOG.md#4210--2026-11-10)

- `@wcstack/lint`: `wcs/submit-without-prevent` and `wcs/tag-package-missing` are errors. A page that passed `wcs-validate --errors-only` with one of them now fails it.
- `@wcstack/lint`: `wcs/session-read-at-module-top` is new. A `localStorage` / `sessionStorage` / `document.cookie` read at the top level of a `<wcs-guard-handler>` module is an error. The same read at the top level of a state module is a warning, and that includes a seed read from storage on purpose: bind the key with `<wcs-storage>`, or read the value in the method that uses it.
- `@wcstack/lint`: `wcs/event-token-unbound` (warning) is new. It reports a name in `$eventTokens` that no `eventToken.` binding emits.
- `@wcstack/lint`: the rows of a list changed in place are no longer reported field by field as missing.
- `@wcstack/state` console: `[wcs/binding-path-missing]` can name a row field of a list a getter returns (beside a near name). It can also name a path under a list that started empty, once that list has rows.
- `@wcstack/devtools`: the closed badge shows a red count when the runtime logged failures. The header has a button that shows only the failures, and the Wiring pane marks a path the runtime reported as unresolved.

Workarounds became unnecessary: a second `wcs-validate` run without `--errors-only`, made only to see a form that submits or a tag whose package is not loaded (both are errors now).

### 4.22.0

2026-11-12 — [CHANGELOG](../CHANGELOG.md#4220--2026-11-12)

- `@wcstack/state`: in script evaluated for a row, a path that starts with `.` is relative to that row: `this[".firstName"]` is `this["users.*.firstName"]` inside `get "users.*.fullName"()`. Such a key read `undefined` without a word before, so no working page changes. With no row (a top-level accessor, a method called from outside a row) it throws `#1402`.
- `@wcstack/state`: an accessor key that lists paths separated by commas declares the accessor for each of them (`get "users.*.fullName,employees.*.fullName"()`). The separator is the comma alone: with a space, the `diagnostics` add-on fails the initialization with `[wcs/accessor-list-syntax]`.
- `@wcstack/state` console: `[wcs/accessor-list-path]` is a new warning. It names a full path of one list's rows in the body of an accessor declared for several lists, with the relative path to write.
- `@wcstack/lint`: `wcs/accessor-list-syntax` and `wcs/accessor-list-path` are new, both errors. `wcs/wildcard-rank` is an error for a relative path in an accessor whose key has no `*`, and for one handed to `$resolve`, `$setAll` or `$update`.
- `@wcstack/lint`: a relative path in a row accessor is checked as the path under the row. A relative path in a method is not checked.

Workarounds became unnecessary: the same accessor body written once per list, and a row accessor repeated under a filtered copy (`get "shown.*.fullName"()` beside `get "users.*.fullName"()`).

### 4.23.0

2026-11-15 — [CHANGELOG](../CHANGELOG.md#4230--2026-11-15)

- `@wcstack/state` (`.`, `/auto`, the `wcstack/auto` bundle): the new `forms` add-on. State does not write a field while it is composed with an IME; the write is applied when the composition is over. A split page installs `@wcstack/state/features/forms`.
- `@wcstack/state`: a field whose value is not the one state last saw there is told to state on `change`, and before a form's `submit` handlers run — an `input` (and `change`) event that does not bubble, dispatched on the field. A listener on the field itself hears one more event.
- `@wcstack/state`: after a reset (`<button type="reset">`, `form.reset()`) state takes the reset values of the form's bound controls. A page that used a reset to blank the fields and meant state to keep its values must clear the fields another way.
- I/O nodes: for the 34 nodes whose work does not depend on where they are ([timing-and-firing-contract.md](./timing-and-firing-contract.md) §25), a move with `moveBefore()` is not a disconnect: in a row a reorder moves (Chromium 133+, Firefox 144+) a request, a connection or a timer goes on. A page that relied on a reorder to start a `<wcs-fetch>` again, or to restart a `<wcs-timer>`, must do so itself.
- `@wcstack/router`: the route a slow guard redirects a page load to is bound. A guard whose import does not resolve is told that a guard is a `blob:` module.
- Console: `[wcs/form-control-one-way]` (`@wcstack/state`'s diagnostics) and `[wcs/fetch-body-gone]` (`@wcstack/fetch`) are new warnings.
- `@wcstack/lint`: `wcs/radio-name-shared`, `wcs/number-written-as-string` and `wcs/two-way-output-filter` are new warnings: a page with one of those shapes fails `--strict`. A key whose value the lint cannot read gives one `wcs/path-dynamic-unknown` info where it gave a `wcs/binding-path-missing` warning per path. `attr.aria-invalid: flag` and the other ARIA states are no longer warned about.

Workarounds became unnecessary: a field that normalizes what is typed bound one way and written from a handler to protect a composition (a setter is enough; a handler is still the way to keep the caret while formatting); code that skips a field being composed when another tab's draft is applied; a `change` listener that copies a field into state for password managers; a clear method written only because `type="reset"` left state behind; a state seeded with literals written out because `team: init.team` made the lint report every path; the landing route checked in the page because a guard that redirected it left the route unbound. An upload or a fetch kept out of the rows that move is unnecessary in Chromium and Firefox, and still needed for Safari.

### 4.24.0

2026-11-15 — [CHANGELOG](../CHANGELOG.md#4240--2026-11-15)

- `@wcstack/fetch`: `<wcs-infinite-scroll>` runs its target at more moments ([timing-and-firing-contract.md](./timing-and-firing-contract.md) §26). With the sentinel on screen: when the target's `url` is written or changed while nothing is in flight, when a request ends and the `url` changed meanwhile (or the request was aborted), and when a request ends after adding rows with the `url` moved on. A list in a tall window fills by itself, and a `url` that changes with the sentinel on screen is fetched without a scroll. It never runs a `url` twice from there, and a response that added no row ends it.
- `@wcstack/fetch`: `<wcs-fetch>`'s `fetch(url, init)` uses a string given as its first argument as that request's url (`init`: `method`, `headers`, `body`). `fetch()` ignored its arguments before: a command token that passed a url to an element with its own `url` now fetches what it passed.
- `@wcstack/fetch`, `@wcstack/intersection`: `root` takes an id or a selector on both `<wcs-infinite-scroll>` and `<wcs-intersect>`. A value that named nothing is still the viewport; one the other form finds now names that element.
- `@wcstack/state`: in a `for:` row or an `if:` block, an element that follows a custom element under the same parent keeps its delegated handler on itself. A button after a `<wcs-link>` runs its handler; it ran none, or the next button's.
- `@wcstack/state`: a `$watch` on a path a setter writes fires once at start for the value an element handed over through that setter.
- `@wcstack/router`: `to` is a property of `<wcs-link>`: `data-wcs="to: .href"` works as `attr.to:` does.
- Console: `[wcs/body-binding]` (`@wcstack/state`'s diagnostics), `[wcs/infinite-scroll-root]` and `[wcs/root-margin-unit]` (`@wcstack/fetch`), `[wcs/intersect-root]` and `[wcs/root-margin-unit]` (`@wcstack/intersection`) are new warnings. A `root-margin` with no unit no longer throws out of `<wcs-infinite-scroll>`.
- `@wcstack/lint`: `wcs/body-binding` and `wcs/link-handler` are new **errors** — `data-wcs` on `<body>` / `<html>`, an `on*:` on `<wcs-link>`: neither binding ever did anything, and a page with one fails `--errors-only` now. `wcs/root-margin-unit` is a new warning. `wcs/delegated-current-target` also reports a read inside a nested function, and `wcs/getter-untracked-read` a getter that reads the window or the document. Every `@typedef` of a JSDoc block is read.

Workarounds became unnecessary: a static `url` for page 1 on the `<wcs-fetch>` a `<wcs-infinite-scroll>` runs, and a first page asked for from `$connectedCallback`; rows or pages made large enough to push the sentinel out of the window; `<wcs-intersect>` with `reobserve()` used only because `<wcs-infinite-scroll>` stopped after a short page; a url written first and the `fetch` command emitted from a `$watch` on it; a plain `<a>` in place of `<wcs-link>` in a row because the button beside it did not answer; a value an element hands over at start applied once more in `$connectedCallback`.

### 4.24.1

2026-11-15 — [CHANGELOG](../CHANGELOG.md#4241--2026-11-15)

- `@wcstack/fetch`: `<wcs-infinite-scroll>` no longer asks for a page the window does not need when the user is scrolling as a page lands ([timing-and-firing-contract.md](./timing-and-firing-contract.md) §26.1). In 4.24.0 it was one page ahead then — Chromium, most of the time. Nothing to change in a page; a test that counted requests during a scroll may count one fewer.

### 4.24.2

2026-11-16 — [CHANGELOG](../CHANGELOG.md#4242--2026-11-16)

- `@wcstack/router`: `params` and `typedParams` hold percent-decoded values: at `/users/%E2%82%AC`, `params.id` is `"€"` (it was `"%E2%82%AC"`). Remove a `decodeURIComponent()` of your own around a param — decoding twice throws for a value with a `%` in it. An encoded slash is a `/` inside the value, and `params['*']` is the remaining segments, each decoded, joined with `/`. `path`, and a guard's `toPath` / `fromPath`, stay in the URL's form (router README §3.6).
- `@wcstack/router`: a static segment of a route's `path` is the characters as written. `path="/v1.0"` no longer matches `/v1x0`. A `path` that leaned on being a regular expression (`path="/(en|ja)"`, `path="/v\d+"`) matches only that text: use a parameter or a catch-all and look at the value.
- `@wcstack/router`: a route whose `path` has a character outside ASCII, or a space, matches its URL, and a `<wcs-link>` to such a path is the current page there. Where a fallback route showed for those URLs, the route shows now.
- `@wcstack/router`: without the Navigation API, `navigate("/users/€")` gives `path` in the URL's form (`/users/%E2%82%AC`), as a load of that URL does.

Workarounds became unnecessary: a route path written percent-encoded, or kept to ASCII, because the readable one matched nothing; a param decoded by hand; a route path that avoided `.`, `+` and brackets.

### 4.25.0

2026-11-17 — [CHANGELOG](../CHANGELOG.md#4250--2026-11-17)

- `@wcstack/tilt`: a refused `requestPermission()` — on an iPhone, a call that does not come from a tap, which is refused without the question being shown — leaves `permissionState` as it was, with `error` set and `errorInfo.recoverable` `true`. `"denied"` is the user's answer only. A page that read `"denied"` after a call at load as "show the button" reads `permissionState !== "granted"`. Where there is no `DeviceOrientationEvent` at all, `requestPermission()` and `start()` set `error` (`capability-missing`); `requestPermission()` answered `"granted"`.
- `@wcstack/contacts`: a picker closed without a choice sets `cancelled` and leaves `value` as it was (it wrote `value: []`); `select()` resolves `null`.
- `@wcstack/credential`: where the browser has no `PasswordCredential` (Firefox, Safari), a `get()` that asks for `password` or `federated` and every `store()` end as `capability-missing` without calling the browser (they were `credential-failed`). `store({ id, password })` builds the `PasswordCredential`; `preventSilentAccess` is a command.
- `@wcstack/accelerometer`, `@wcstack/gyroscope`: where the browser has no sensor class but has `devicemotion` — Safari on an iPhone or an iPad, Firefox — `start()` reads `devicemotion` (it was `unsupported`), with `requestPermission` / `permissionState` for the iPhone's motion question. Firefox on a desktop has the event and no sensor: no error, no reading, `supported` `true`.
- `<wcs-fullscreen>`, `<wcs-pointer-lock>`, `<wcs-pip>`: a disconnect publishes `active: false` (state kept `true`); a moved element reports `false`, then `true`. A pointer lock Firefox refuses sets `error`.
- `@wcstack/websocket`: `close()` ignores a first argument that is not a number (and `reason` with it); `@wcstack/idle`: `start()` one that is not a number. Both took the event an `on…: $command.x` binding emits first.
- `wcBindable.properties` gained `supported` on the thirteen screen and sensor elements, `heading` on `<wcs-tilt>`, `permissionState` on `<wcs-accelerometer>` / `<wcs-gyroscope>`, `unsupportedReason` on `<wcs-permission>`: a spread (`...: path`) receives them.
- Console: `[wcs/io-error-unobserved]` (`@wcstack/state`'s diagnostics: an element state binds reported a failure and nothing reads it) and `[wcs/frequency-invalid]` (the four sensors) are new warnings. Chromium no longer prints `Unrecognized feature: 'ambient-light-sensor'` for `<wcs-permission name="ambient-light-sensor">`.
- `@wcstack/lint`: `wcs/command-event-argument`, `wcs/frequency-invalid`, `wcs/output-path-written` and `wcs/target-selector` are new warnings. `wcs/path-readonly` (**error**) reports an element's output bound to a getter without a setter — the runtime refused such a page — and a two-way member of a custom element so bound without `#ro` (`<wcs-storage data-wcs="value: total">` with `get total()`: write `value#ro:`, or an accessor pair with `#init=element`). `wcs/token-undeclared` (**error**) reports a token used in a state that has no `$commandTokens` / `$eventTokens` at all, and a `$on` entry that is not in `$eventTokens`. A page that passed `--errors-only` with one of these fails now.

Workarounds became unnecessary: a `devicemotion` listener of the page's own and its call of `DeviceMotionEvent.requestPermission()`; a `deviceorientationabsolute` / `webkitCompassHeading` listener to find north; `"denied"` with a non-null `error` read as "not asked yet"; feature detection by hand to decide whether to offer a button (`supported`); the page's own reading of `document.permissionsPolicy` (`unsupportedReason`); `navigator.credentials.preventSilentAccess()` called by hand and `new PasswordCredential(…)` built by the page; an empty array from `<wcs-contacts>` treated as "closed"; an `if:` around `<wcs-permission name="ambient-light-sensor">`; `stop` emitted before `start` to restart a sensor that failed. The storage README's "Saving on demand" example is rewritten: the form it showed up to 4.24 (`manual` with `trigger:` on a getter) logged `[wcs/path-readonly]` on every change and never restored what it saved.

### 4.26.0

2026-11-19 — [CHANGELOG](../CHANGELOG.md#4260--2026-11-19)

- `@wcstack/debounce`: `<wcs-debounce>` / `<wcs-throttle>` `value` starts `null` (it was `undefined`, and seeded the slot bound to it with `undefined` at load).
- `@wcstack/sse`, `@wcstack/websocket`: clearing `url` (`null`, `""`, the attribute removed) closes the connection, `manual` elements too; it left it open. A `close()` called next to clearing `url` is no longer needed.
- `@wcstack/sse`: `<wcs-sse>` closes its stream in `beforeunload` and opens it again when the document stays; `pagehide` / `pageshow` as `<wcs-ws>`. Remove a page's own `beforeunload` listener that closes the stream: under the router in WebKit it closed the stream at the first navigation for good. In WebKit `connected` goes `false` → `true` on each router navigation.
- `@wcstack/fetch`: `fetch(url, init)` takes a `URL`; any other value that is not a string, an event, `null` or `undefined` warns (`[wcs/fetch-url-argument]`). A successful `204` / `205` is read like a `HEAD`: no body, `value` `null`, no error — a `204` labelled JSON was a network failure.
- `@wcstack/state` (diagnostics): `this.$command.<an undeclared name>` throws the binding's error with the near name (it was `undefined`, and `.emit()` threw a nameless `TypeError`; `?.emit()` on it did nothing and now throws). An inline state that does not parse is explained as TypeScript syntax, not as a Content-Security-Policy problem.
- `wcs-tsc` and the VS Code extension check an inline `<wcs-state>` script as JavaScript: JSDoc types count, and TypeScript syntax is an error where it stands. `allowJs`, `checkJs` and `noImplicitThis` are no longer required.
- `@wcstack/state/define`: a `$on` handler's parameters are typed (`this` in a handler is an error), and `this.$command` has the names in `$commandTokens`.
- `@wcstack/lint`: a `.ts` state's getters and methods with a return type are read, and the script rules check them — new errors can appear there, and the false reports go. An element in a `.ts` module is checked (`wcs/tag-member-unknown`, error). New warnings `wcs/filter-arg-enum` and `wcs/drift-state-key`; `wcs/filter-input-type` covers rows and schema types. A manifest `wcs-schema emit` wrote (with `stateSource`) applies only to the pages whose root `<wcs-state src>` is that file; regenerate a 4.25 manifest to scope it.
- `@wcstack/server`: a `<template>` inside a table renders (it threw `[wcs/wildcard-rank]`); new `setInnerHTML`. `@wcstack/testing`: the same tables mount; `app.state<S>()` is typed. `@wcstack/typescript/vite`: `wcstack()` builds `<wcs-state src="./state.ts">` with Vite.

Workarounds became unnecessary: a Vite plugin of the page's own and `vite-ignore` on inline state and guard scripts; methods written without `: void` for the lint; an inline state with no JSDoc, its shapes copied as literals; a schema kept out of manifest discovery and passed by hand; `$on` handlers forwarding through a hand-written interface, and `this.$command.x!`; a page's own unload listeners around `<wcs-sse>` and a `close()` on sign-out; a `typeof` guard against `undefined` in a `<wcs-debounce>` slot's `$watch`; a `<ul>` in a unit test where the page has a table; `response-type="text"` for a `204`.

### 4.27.0

2026-11-23 — [CHANGELOG](../CHANGELOG.md#4270--2026-11-23)

- `@wcstack/state`, `@wcstack/signals`: a binding hears only its element's own event. A nested element's bubbling event of the same name no longer reaches an outer element's `eventToken.*`, output binding or `bindNode` signal; it did, with the inner element's `detail`.
- `@wcstack/state` (the `forms` add-on): before state binds a form, the browser never sends one whose submit is prevented, and a submit made then is made again once the form is bound. What the user typed before binding is kept and told to state; the state's value erased it.

Workarounds became unnecessary: a submit button disabled in the markup until state binds it; an `event.target` check in the handler of an element that holds a nested element of the same kind.

### 4.28.0

2026-11-23 — [CHANGELOG](../CHANGELOG.md#4280--2026-11-23)

- `@wcstack/state` (the `scopes` add-on): `#ro` on one key of a mount holds for a component mounted inside. Handed `state.view#ro: view` and handing `view` on, the inner component's write under `view` throws `[wcs/mount-readonly]` and its two-way bindings do not write back; it landed on the page's data. A page that relied on it drops `#ro`, or writes on the host.
- `@wcstack/state` (`scopes`): a DCC's `$connectedCallback` sees the first value the page gave it (it saw the default; the value landed after the callback and before the watches started).
- `@wcstack/state` (`scopes`): an element's write under the mount path of a volume that has not grafted yet is kept until the volume grafts. It threw `Path "…" does not exist`, and one made while the page was being bound failed the root.
- Console: `[wcs/binding-path-missing]` / `[wcs/read-path-missing]` now also report a path a mounted component names when its first key is missing on the component and on its host (`… in <plot-tile> — its host's "…" — …`), once per key; `[wcs/dcc-attribute]` reports a DCC's input written as an attribute. Gone: `[wcs/write-path-missing]` for a volume's mount path when the volume loaded before its root and for a mounted component writing the tree it was handed, and `[wcs/binding-path-missing]` for a component's exported getter while the component's file is on its way.
- `@wcstack/autoloader`: an eager key that names no loader gets the loader whose postfix matches the file it is mapped to (it was matched against the key, so it was always the default loader). A page that registered a loader with a postfix and relied on eager files of that extension going to the default loader names the loader in the key (`|vanilla`). An eager key mapped to an `.html` file goes to the new `dcc` loader.
- `@wcstack/router`: on the fallback path (no Navigation API) a click on a `<wcs-link>` in the content of the route being left no longer throws.
- `@wcstack/testing`: `mount()` turns `<template shadowrootmode>` into a shadow root and waits for the page's DCCs; `installDom()`'s restore closes the window first. `@wcstack/typescript`: `wcs-schema emit --mount` records the mount (`stateMounts`), and the root's `check` passes for a tree with volumes — emit each volume once more for a manifest merged by an earlier version.

Workarounds became unnecessary: a loader of the page's own that fetches a DCC's file and parses it with `setHTMLUnsafe()`, and `|loader` in every eager key; an I/O element bound to a root key and copied to and from a volume by `$watch`; `[wcs/write-path-missing]` for a mount path allowed in browser tests, and a poll for "the volumes are there" (a volume's `connectedCallbackPromise` resolves once it has grafted); a DCC that derives its list in a getter with a cache because a `$watch` missed the first value; a plain link that asks the router in place of a `<wcs-link>` inside a route; a DCC's definition installed by hand before `mount()` in a unit test; `wcs-schema check` run for the volumes only.

### 4.29.0

2026-11-25 — [CHANGELOG](../CHANGELOG.md#4290--2026-11-25)

Nothing changes at run time: this release is the lint (`@wcstack/lint`, and the VS Code extension 2.22.0).

- **A page that uses a part is checked through the part**, and may fail where it passed.
  - A Declarative Custom Component: its markup is checked against its own state and the page's against the page's (they were one set of keys). `wcs/tag-member-unknown` (error) reports a member the part does not declare (`<my-pager data-wcs="totl: n">`), `wcs/dcc-declaration` (error) a definition the runtime refuses, `wcs/dcc-attribute` (warning) an input written as an attribute. The definition is read from the page or from the file the import map names for the autoloader's `dcc` loader.
  - A class part (`bind-component`): `wcs/nested-assign` and `wcs/array-mutation` (errors) in its methods, reported at the part's file; `wcs/binding-path-missing` (warning) for a path of its template whose first key is neither the part's, nor handed to it, nor on the object it is mounted on. A page's read of a getter the part exports is no longer reported.
- `wcs/radio-before-value` (warning): `radio:` / `checkbox:` written before the binding that gives the control its value. No radio is checked at the first render; write the value first (`attr.value: .value; radio: theme`).

Workarounds became unnecessary: the getters a part exports, declared by hand as optional keys in the JSDoc type of the page's data so that the lint accepted the page.

### 4.30.0

2026-11-26 — [CHANGELOG](../CHANGELOG.md#4300--2026-11-26)

- `@wcstack/state`: **with `$listKeys`, an assignment reaches a getter that reads the list also when only fields of the rows changed.** A getter such as `this.cards.filter((c) => c.status === "done")` now follows a refresh (a card whose status changed used to leave its column and enter no other), and a `$watch` on the list fires for such an assignment.
- `@wcstack/state` (the diagnostics add-on): three new console warnings where a page has what they name — `[wcs/attribute-mustache]` (`{{ }}` in an attribute value), `[wcs/structural-element]` (`if:` / `for:` on an element that is not a `<template>`), `[wcs/style-object]` (`style:` given an object). A binding whose right side is an expression is told "An expression is not a path" where it was offered a near name.
- `@wcstack/lint` (and the VS Code extension 2.23.0): **new rules may fail a page that passed.** Errors: `wcs/binding-expression`, `wcs/structural-element`, `wcs/collection-mutation`, `wcs/inline-import`. Warnings: `wcs/attribute-mustache`, `wcs/row-id-shared`, `wcs/event-name-case`, `wcs/key-binding`. An expression in a binding was a path warning — or nothing.
- `@wcstack/lint --strict`: **a state the lint could not read at all fails the run** — a `<wcs-state src>` it cannot find (a path from `/` needs `--root`), a state with a `...spread` at its top (give a `stateSchema`).
- `@wcstack/sse`: in WebKit the stream is no longer closed and reopened on every `<wcs-link>` of the router (the first link of a page load still reconnects once).
- `@wcstack/router`: `<wcs-link current="page">` names the `aria-current` of an active link.

Workarounds became unnecessary: an `EventSource` of the page's own in place of `<wcs-sse>` under the router in WebKit; plain `<a>`s with a click handler for a navigation whose link is the current page on the paths under it; reading rows through `$getAll` only so that a getter over a `$listKeys` list follows a refresh.

### 4.31.0

2026-11-27 — [CHANGELOG](../CHANGELOG.md#4310--2026-11-27)

- `@wcstack/lint` (and the VS Code extension 2.24.0): **new findings may fail a page that passed `--strict`.** With a `stateSchema`, a path where the schema says nothing (`items: {}`, what `wcs-schema` writes for a list that starts empty, a value typed `null`, `any`) is checked as without a schema — a warning where it was silent. `wcs/getter-untracked-read` reports a getter that reads a list's rows (`this.incomes.reduce((t, row) => t + row.amount, 0)`) when that field is written by path: an error when a binding on the page writes it, a warning otherwise. A missing top-level name gets a did-you-mean.
- `@wcstack/typescript`: `wcs-schema emit` writes an `enum`'s values and an `anyOf`'s members in a fixed order — the next emit rewrites those arrays once; `check` ignores their order, so a manifest written by an earlier emit still passes. An accessor declared for several paths (`get "a.*.x,b.*.x"()`) is in the schema, and a list whose rows have no type is named in a warning.
- `@wcstack/testing`: **`mount()` rejects a page with a `<wcs-state>` when its `bootstrap` list leaves the tag undefined** — a list replaces the default `[bootstrapState]`. It builds the page out of the document and then moves it in, so each element connects with its children.
- `@wcstack/router`: a `<wcs-link>` that connects before any router is in the document waits a microtask before it builds its anchor, and its `href` is built again on each location change.

Workarounds became unnecessary: `<wcs-link>`s placed after the `<wcs-router>` only so that `mount()` could build them under happy-dom, and tests that find a link by `wcs-link[to="…"] + a` because its `<a>` had no text; a JSDoc type added to a list only so that a generated schema kept its rows checked (keep it: with it, a typo is an error, not a warning).

### 4.32.0

2026-11-28 — [CHANGELOG](../CHANGELOG.md#4320--2026-11-28)

- `@wcstack/router`: **a page can ask in its own dialog before leaving.** `leaveHold: dirty` holds a navigation to another route — a link, Back / Forward, `navigateUrl` — `leaving` names where to, and the router's commands `proceed()` / `stay()` answer (router README, "A page's own "leave?" dialog"). A navigation that leaves the page still gets `leaveConfirm`; in a browser without the Navigation API, Back / Forward are not held.
- `@wcstack/sse`: in WebKit the first `<wcs-link>` of a page load no longer reconnects the stream — no same-document navigation closes it now. A `beforeunload` with no `navigate` before it closes the stream a task later.
- `@wcstack/lint` (and the VS Code extension 2.25.0): two apps with a generated schema are checked in one run — two `stateSchema`s that name different state files are each applied to the pages that load their file, where they were a `wcs/manifest-state-collision` error and neither was used. The pages of both may get findings they did not have.

Workarounds became unnecessary: the same guard on every other route, nav links built by hand and Back undone with `history.go(1)` for an in-page "leave?" dialog; an `EventSource` of the page's own in WebKit where the first link's reconnect lost events; a generated manifest left uncommitted, or one lint run per app, where two apps are checked together.

### 4.33.0

2026-11-29 — [CHANGELOG](../CHANGELOG.md#4330--2026-11-29)

- `@wcstack/state`: **a `$stream` whose `args` returns `null` is not run** — not started (`idle`, `source` not called), or stopped with what it folded kept. A page that relied on `source(null, signal)` returns `undefined` or another value (streams.md, "Starting and Stopping").
- `@wcstack/state` (the diagnostics add-on): new warnings — `[wcs/stream-error-unobserved]`, `[wcs/stream-source-shape]`, `[wcs/stream-fold-in-place]`, `[wcs/stream-value-written]`, `[wcs/event-before-binding]`; and from list-keys `[wcs/list-keys-getter]`. Each is said once; a page that checks its console in tests may see one.
- `@wcstack/state` (types): `defineState` narrows `$streamStatus` / `$streamError` to the declared names — an undeclared name is a type error — and `WcsStateApi` is a type alias now.
- `@wcstack/signals`: `resource` / `streamResource` restart on what `args` reads only: a signal `source` reads before its first `await` no longer restarts them. A second copy of the reactive core warns once (`[wcs/signals-second-core]`).
- `@wcstack/lint` (and the VS Code extension 2.26.0): `wcs/stream-declaration` (error), `wcs/html-sink-input` and `wcs/event-before-binding` (warnings), and `wcs/signals-dual-entry` reading the page's local modules — a page that passed `--strict` may get findings.

Workarounds became unnecessary: an empty `ReadableStream` returned for "nothing to ask yet", and a `$watch` that copies a stream's value to a key of the page's own to stop it and keep the answer.

### 4.34.0

2026-11-29 — [CHANGELOG](../CHANGELOG.md#4340--2026-11-29)

- `@wcstack/state` (`.` and `/auto`): **new warnings, `[wcs/v5-migration]`** — what 5.0 changes, said to a page that does it: a list assigned other objects with the ids its rows had, a stored value the first sync writes over, a form the browser sent because nothing prevented it, `$postUpdate` with a `*`, a number input that wrote a string, and more. Each is said once per kind and subject; a page that checks its console in tests may see one. Nothing a page does changes, and a `/core` page hears them only if it installs `@wcstack/state/features/v5-migration`.
- `@wcstack/state`: `[wcs/input-undefined]` and `[wcs/delegated-current-target]` end with what 5.0 does — a test that compares the whole text sees it. So does `@wcstack/router`'s `[wcs/base-href-missing]`.
- `@wcstack/storage`: `<wcs-storage key="…">` warns once (`[wcs/v5-migration]`): 5.0 takes the key as `storage-key` only. Write `storage-key="…"` (and `storageKey:` in a binding) — the same input since 4.6.
- `@wcstack/lint` (and the VS Code extension 2.27.0): `wcs/v5-migration` (info) for what the markup and the scripts show of it, and ten messages that end with what 5.0 does. `--errors-only` and `--strict` judge as before.

No workaround became unnecessary: this release changes no behavior. What to write so that a page does the same on 5.0 is in [migration-v5.md](./migration-v5.md).

### 4.35.0

2026-12-20 — [CHANGELOG](../CHANGELOG.md#4350--2026-12-20)

- `@wcstack/router`: **a `<form method="post">` whose `action` is under the basename is sent to the server** in a browser with the Navigation API, as in one without it (#829). A page that counted on such a form changing the route — a handler that keeps the fields and lets the submission go on to another route — sends the form now, and the server has to answer it: prevent the submission and navigate from the handler (`onsubmit#prevent: …`). With `leaveConfirm` set, the router asks first. A `method="get"` form stays an SPA navigation.
- `@wcstack/state` (the diagnostics add-on, in `.` and `/auto`): a new warning, `[wcs/template-children]` — a `for:` / `if:` template whose markup is on the element itself, not in its `.content` (React's JSX and Vue's templates build them so), drew nothing without a word. A page that checks its console in tests may see it. The look 5 s after the page was ready no longer leaves a node for every attribute of the page.
- `@wcstack/state` (the forms add-on): a field taken out of the page while it was composed (an IME), and given the focus again, is written again (#892). Up to 4.34 every later write was held, and the next character typed wrote the field's old text back.
- `@wcstack/server`: `renderToString()` renders in Bun, Deno and Cloudflare Workers (`nodejs_compat`), and a render leaves neither its state's module nor its data in the process (#876). The server compiles a state file once and runs it for each render: a loader hook does not see it, and `import.meta.url` has no `?wcs-render=` (the server's README). It needs `@wcstack/state` 4.35; with an older one the state imports its module as before.
- `@wcstack/clipboard`: the README's read example binds the outputs through a spread (`...: clip`); its `text: pasted` failed the page's initialization on 4.34.

Workarounds became unnecessary: dispatching `compositionend` yourself before moving a field that is being composed (#892), and restarting a server process to let go of what renders left behind (#876).

### 4.36.0

2026-12-23 — [CHANGELOG](../CHANGELOG.md#4360--2026-12-23)

- `@wcstack/state`: **an `$on` handler finds the event's value in the path bound to the same output, in whichever order the two are written** (#965). With `eventToken.errorInfo: failed` before `errorInfo: info`, `state.info` in the handler was the previous value. A handler that compares the two values keeps the previous one itself.
- `<wcs-fetch>`, `<wcs-ws>`, `<wcs-wakelock>`, `<wcs-upload>`, `<wcs-credential>`, `<wcs-contacts>`, `<wcs-share>`, `<wcs-eyedropper>`, `<wcs-worker>`, `<wcs-sse>`, `<wcs-camera>`, `<wcs-listen>`: **a command issued inside an event of the element takes effect as one issued after it** (#952, #953). A retry from the `errorInfo` event left the old `error` beside the new value, and a stop from inside an event could leave a connection, a lock or a worker running. `error` and `errorInfo` are both set before either event.
- `<wcs-camera>`: `stop()` while the browser asks for the permission keeps the camera off; it came on after the `stop()`. `<wcs-listen>`: `start()` soon after `stop()` or `abort()` begins when the old session has ended; it was lost.
- `<wcs-upload>`: a `method`, `url` or header the browser refuses goes to `error` and `errorInfo` (`invalid-argument`), and `upload()` resolves to `null`. The call rejected, so a page that caught that reads `error` instead.
- `<wcs-storage>`: **two tabs that answer each other's saves stop after 100 in a row** (#963), with `errorInfo.code` `save-loop` and `[wcs/storage-save-loop]` in the console. A page sees it only where the two tabs make different texts of one value: two versions of the app under one key, or a random id or a time stamp in the getter. The README told you to migrate a stored object in the setter under the same key, which is how the first of them comes about: change the key with the shape.
- `@wcstack/server`: `renderToString(html, { concurrent: true })` renders alongside other renders, for a server whose pages wait for an API. Without the option a render waits for the one before it, as before.
- `@wcstack/server` with `@wcstack/state`: **each render starts from the default configuration.** A server that passed `bootstrapState()`'s options in its first render only passes them in every render's `bootstraps`.
- `@wcstack/server` with `@wcstack/router`: each render has its own `<head>` and reads its `<wcs-layout src>` file itself, and waits for it. A server that cannot reach that file at the page's own origin waits until the request fails or `timeoutMs` runs out: put the template in the page (`layout="id"`).

Workarounds became unnecessary, for the elements above: putting off a retry or a stop issued in a handler (`queueMicrotask`, `setTimeout`), and writing `errorInfo:` before `eventToken.errorInfo:`.

### 4.37.0

2026-12-24 — [CHANGELOG](../CHANGELOG.md#4370--2026-12-24)

- **Every I/O element: a command issued inside an event of the element takes effect as one issued after it** (#953). 4.36.0 did it for twelve; the rest follow. Among them: a `start` in the handler of the last `tick` of a `repeat` or `once` run of `<wcs-timer>` / `<wcs-raf>` begins the next run, a `trigger` inside `<wcs-debounce>`'s `fired` counts, and a `save` in the handler of `<wcs-storage>`'s `loading` is no longer overwritten by the older one.
- `<wcs-timer>`, `<wcs-raf>`: the element's own `running` is `false` in the handler of that last `tick` already. `running-changed` still comes after it, so a bound path changes when it did.
- `<wcs-timer>`: `resume` waits for the time left of the period also after a change of `interval`, and after an earlier run stopped in the middle of a period.
- `<wcs-recorder>`: the clip of a `stop()` arrives also when the element leaves the page right after it, and a `start()` before the clip has come begins the next recording once it has. Both were lost. A stream whose tracks have all ended goes to `error` and `errorInfo`; `start()` threw.
- `<wcs-fullscreen>`, `<wcs-pointer-lock>`, `<wcs-pip>`: an exit while the browser is still answering the request takes effect. The page went into fullscreen (took the pointer, opened the small window) after it.
- `<wcs-notify>`: `close(tag)` and `closeAll()` right after `notify()` close a Service Worker notification that is not displayed yet; in Firefox it stayed.
- `<wcs-geo>`, `<wcs-clipboard>`: `loading` stays `true` until the last of overlapping operations has ended.
- `<wcs-storage>`: `value` is already the new one in the handler of `loading` (`true`); the events and their order are the same. `<wcs-audio>`: `warnings` is told once the graph is built, not in the middle of it.

Workarounds became unnecessary: putting off a command issued in a handler (`queueMicrotask`, `setTimeout`), for the elements 4.36.0 did not cover; keeping a `<wcs-recorder>` in the page, or its next `start()` back, until `recorded`; waiting for `active` before an exit.

### 4.37.1

2026-12-25 — [CHANGELOG](../CHANGELOG.md#4371--2026-12-25)

- `@wcstack/state`: in a shadow root with a `CustomElementRegistry` of its own, **a custom element in a `for:` row or an `if:` branch works in today's browsers** (#956). With 4.37.0 it stayed empty in Chrome 158 and later, Firefox and WebKit, whatever the page did; only elements outside rows and branches worked. A page without scoped registries is not affected.
- `@wcstack/state`: a tag that both the page and the shadow root define has the shadow root's class in a row or a branch too. It had the page's there.

Workarounds became unnecessary: defining a widget's element in the page's registry as well, so that its rows show something.

## Still needed on 4.37.1

- A stored value outlives a deploy, and nothing checks it: change the `<wcs-storage>` key with the shape of the object, and seed the new key from the old one once (storage README §2).
- A `$stream` cut by the page going away (a reload, a link out) ends as `error` with the browser's network error: a page that shows the status marks `beforeunload` itself to call it "left the page" (the counter-assist seam app; `[wcs/stream-error-unobserved]` stays quiet then).
- Markup another library inserts (htmx's swaps, a Turbo frame) is handed to the binder by whoever inserts it, and released when it is thrown away; a history cache that restores a drawn page is turned off on pages with islands ([islands.md](./islands.md)).
- Firefox before 159 and Chrome before 146 have no scoped custom element registries: a widget on a page that runs its own wcstack decides what to do there ([islands.md](./islands.md)).
- The lint reads a part only where it finds its file: a page that names its parts from `/` (`"@components/x-card": "/parts/x-card.js"`) is linted with `--root=<the site's directory>`, and the editor, which has no root, says nothing of those parts. A part whose state is not an object literal is not read, and neither is what a part's methods read (lint README, "What a page assembled from parts is told"): unit tests cover the rest.
- A page's state outlives its route: the selection, the search text and the last record are still there when the user comes back, and nothing says so. Reset what the page should forget in a `$watch` on the router's `routeName` (router README, "The state outlives the route"; [coming-from-react.md](./coming-from-react.md)).
- A write to one row's field (`this["todos.0.done"] = v`, a two-way `checked: .done` in a row) does not re-evaluate a getter that reads the field from the row object (`this.todos.filter((t) => !t.done)`): assign the list, or read the fields through `$getAll("todos.*.done", [])` (state README, "`$listKeys`"). The lint reports it (`wcs/getter-untracked-read`) when the field is written by path.
- A volume does not read the root, and the root's `$connectedCallback` and `$watch` run before a volume that arrives later has its keys and methods: hand a volume what it needs, and wait for its `connectedCallbackPromise` (state README, "Mounting Additional State").
- A DCC is given whole values through properties: a write to a field inside an object or array it shares with the page does not reach the other side's rows, and a `$watch` on an input does not run for the first value — read it in `$connectedCallback` as well (state README, "What a DCC Is Given").
- A browser test that leaves a page while an inline state is still being imported may see `<wcs-state> failed to initialize` in Firefox and WebKit: the import was cut off by the unload, and the page was not broken.

- A `<wcs-link>` whose `to` has no query, and that has no `query-keys`, compares the path only (router README, "Active state").
- A repeated query key (`?tag=a&tag=b`) is read two ways: `searchParams` keeps the last value, and a `<wcs-link>` compares every value. Where state reads a key through `searchParams`, give it one value in the links too (router README, "Active state").
- A property binding — `textContent:` included — on a custom element that is not defined yet waits for its definition ([timing-and-firing-contract.md](./timing-and-firing-contract.md) §4.1). Text meant to show before the component loads goes in a child element. Since 4.11 the diagnostics warn when the definition never comes (`[wcs/element-undefined]`), and the lint names a `wcs-*` tag whose package the page does not load (`wcs/tag-package-missing`).
- Safari has no `moveBefore()`: there a row a reorder moves still loses its focus (state README, "Loop (`for`)"), and an I/O node in it its request or connection ([timing-and-firing-contract.md](./timing-and-firing-contract.md) §25). A row the list leaves in place keeps both in every browser.
- A `keydown` handler that acts on Enter checks for an IME composition itself (`e.isComposing || e.keyCode === 229`), and a form control of the page's own resets itself and declares `value` both ways ([forms.md](./forms.md)).
- Before state binds a form, a form in a shadow root is not covered, and a server-rendered page's form works before any script has run: give the latter a `method` and an `action` of its own (state README, "Forms").
- A list that changes its filter aborts the page on its way (`command.abort:`): a `manual` `<wcs-fetch>` does not abort on a new `url`, and the old filter's rows land in the new list ([long-lists.md](./long-lists.md)).
- A node the page's own script inserts into a `for:` row moves the delegated handlers of the elements after it: bind those `on*#direct:` (state README, "Delegated events").
- A link of the page's own back to a row of a list goes to the row's fragment (`navigateUrl = "/#photo-" + id`): a `scrollIntoView()` from a `$watch` is undone when the push navigation finishes (router README, "Where route content lives").
- A route guard is JavaScript in the page: it has no `src=` form, so it cannot be written in TypeScript, and nothing type-checks it. Keep it small (read the session, return a path or `true`).
- No element reports page visibility: a page that stops its sensors on a hidden tab listens to `visibilitychange` itself ([long-lived-pages.md](./long-lived-pages.md)). A sensor element does not say whether the device has the sensor: treat no reading a moment after `start` as none.
- On an iPhone, Safari tells a page the motion and orientation answer only when asked, and asks only from a tap: after a reload `permissionState` is `"unknown"` again, and a page that wants to remember keeps its own note. Whether an orientation lock holds is known only by trying it in fullscreen; Safari has no `lock()` ([device-apis.md](./device-apis.md)).
