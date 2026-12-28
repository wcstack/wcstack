# org-planner — trees and diagrams, touched directly

みどり市 組織再編プランナー: the planner 人事課 uses for a reorganization of a city office, in Japanese — the organization
(a mayor, 12 部, 65 課, 231 係, 2,380 職員; a large set of 11,441 nodes) as a tree you open, search and edit by keyboard or
by dragging, the same plan as an SVG organization chart you pan, zoom, fold and drag in, undoable plans, a 差分 and a
比較 against 現行, and saving with conflict detection.

It is a **seam app** ([docs/seam-apps.md](../../docs/seam-apps.md), org-planner): a first-time author wrote it on
5.0.0-rc.2 from the public documents and the 5.0 draft of the skill, about a tree written once with `$recursion` and
drawn by a component that draws itself, a chart laid out by the same recursive getters, and moves made by hand in
either. What the author found was decided for 5.0 ([docs/v5-direction-2026-11.md](../../docs/v5-direction-2026-11.md)
(ja) §8 26).

```bash
node examples/org-planner/server.js                # http://localhost:3000/   (?size=large: the large set)
WCS_LOCAL=1 node examples/org-planner/server.js    # the repository's packages/*/dist instead of esm.run
```

No build step and nothing to install to run it: the page loads state, router, fetch, storage, raf, debounce and
network from the CDN. The server is Node only (`examples/shared/server.js` plus this app's API); the organization is
generated the same on every start, and the plans are kept in memory.

The page is written for 5.0, and needs the fixes of two of the author's findings (#936, #937), which 5.0.0-rc.3 is the
first release to have. The unpinned CDN lines serve npm's `latest` — 4.x until 5.0.0 is released — so until then run it
with `WCS_LOCAL=1`, over this tree's dists.

## The views

One page with a router; the views live outside the outlet and are shown by the route's name, so choosing a node
(`…/node/<id>`) never draws the tree again.

| View | URL | What it is |
|---|---|---|
| 組織ツリー | `/`, `/node/<id>` | the tree: open, close, すべて開く / 部まで / 課まで / 係まで, search, a WAI-ARIA tree for the keyboard (one tab stop, arrows, Home / End, `*`, type-ahead), moves by dragging or by Ctrl+X / Ctrl+V |
| 組織図 | `/chart`, `/chart/node/<id>` | the plan as an SVG chart: pan, wheel zoom, fold, 職員を表示, moves by dragging |
| 差分 | `/diff`, `/diff/node/<id>` | every change against 現行: moved, renamed, added, deleted, 定員 changed |
| 比較 | `/compare`, `/compare/node/<id>` | 現行 and the plan side by side, the changes marked in both, one selection |

The side panel shows the chosen node (path, 現員 / 定員, 欠員 / 超過, members) and its edits: rename, 定員, add a 係,
delete a 係 (its 職員 move up to the 課), cut and paste. The plan bar creates, opens, renames, deletes and saves plans;
元に戻す / やり直す (and Ctrl+Z / Ctrl+Y anywhere outside a text field) undo and redo every edit.
`/experiments/flat-tree.html` is the author's measurement page, not part of the app: the same rows as one flat `for:`
list, to tell the cost of a component per node from the cost of the rows (below).

## Files

```
server.js                 the API (the author's: 現行, plans with versions, 409 / 400, test hooks) and the pages
server/data.js            the deterministic organization (normal and large) and the server's check of a tree
public/index.html         the page: the I/O nodes, the four views, the side panel, the conflict dialog, the router
public/js/state.js        the state (<wcs-state src>): recursive getters, edits as ops, undo, drags, plans
public/js/org-node.js     <org-node>: one node of the plan, drawing an <org-node> for each child while it is open
public/js/base-node.js    <base-node>: one node of 現行 in 比較
public/js/lib/org.js      pure helpers (move rules, 差分, index paths), tested without wcstack
public/experiments/flat-tree.html   the measurement page
tests/unit                the author's unit tests (Vitest; the state mounted with @wcstack/testing)
```

## How the tree reaches the screen

The author's account.

**The data.** The plan is `tree: [root]` in the state. `$recursion: { "tree.*": "children.*" }` declares where the
shape repeats, so every derived value is written once for every depth: `get "tree.**.headcount"()` (現員: 1 for a 職員,
otherwise the sum of the children's), `badge` (欠員 / 超過 for a 係), `match` / `descMatch` (search), `expanded` (`open`,
or a match below while searching), `selected` / `focused` / `isCut` / `dropTarget` (keyed with `$eq`, so a change
re-evaluates two nodes, not all), ARIA strings, the 差分 mark, and the chart layout. "The whole tree at once" is the union
form: `$setAll("tree.**.open", [], true)` (すべて開く), `$getAll("tree.**.id", [])` and friends (the flat index behind 差分,
search results and the side panel). The depth buttons are fixed paths, one per level
(`$setAll("tree.*.children.*.open", [], true)`), because a recursive write takes no prefix.

**組織ツリー.** `<template data-wcs="for: tree"><org-node data-wcs="state: .; attr.…"></org-node></template>`.
`<org-node>` is a `bind-component` with **no data of its own**: mounted on its row, every path inside is one level deep
(`name`, `headcount`, `children`) and lands on the root's recursive getters. Its shadow root draws the row and, only
while `expanded`, a `role="group"` with `for: children` and an `<org-node>` per child — the same element, so the depth
lives in the DOM. Each host is the `role="treeitem"` with `aria-expanded`, `aria-selected`, a roving `tabindex` and an
`aria-label` bound from the parent's row. One listener on the tree container handles click, keydown and pointer events
for every node (`composedPath()` finds the node through the shadow roots).

**組織図.** The layout is the recursive getter `tree.**.layout`: each node lays out its own subtree from its children's
layouts (部 and 課 side by side, 係 stacked under their 課, 職員 as a block of small boxes when 職員を表示 is on; folded
nodes stop). The root's layout is a flat list of boxes and lines, drawn in one `<svg>` with `for:` templates. Only the
boxes inside a window around the visible area are drawn (`chartShown`, the window snapped to a grid so most frames of a
pan do not change it), and labels are hidden when they would be unreadably small. Pan and zoom write `view` (one
`attr.transform` on the viewport `<g>`).

**差分 / 比較.** 差分 is a getter comparing the plan's flat index with 現行's (stored once as `baseFacts`). 比較 draws 現行
with `<base-node>` — 現行 is outside the recursion anchor, which a state has one of, so its counts are computed once when
it loads — next to a second rendering of the plan's `<org-node>` tree; both read the same 差分 marks and selection.

**Routing.** `<wcs-router>` gives `routeName` and `typedParams`; a `$watch` on `"routeParams.id"` chooses the node the URL
names — on a deep link too, often before the tree has arrived, so the page opens the tree down to the chosen node when
the tree is put on screen. The routes hold only `<wcs-head><title>`.

## How a move is made and undone

Every edit is an **op**, plain data with ids only (`{ type: "move", id, toParent, … }`), applied by `apply(op)`:

- **move**: find the index paths of the node, its old parent and its new parent, and write the two `children` lists by
  path with new arrays (`toSpliced`) **in the same synchronous method** — one update, so no render ever sees the node in
  two lists or in none.
- **rename / 定員**: one path write (`tree.0.children.3.name`).
- **add 係**: the parent's `children` with the new node inserted. **delete 係**: the parent's `children` without it and
  with its 職員 appended; the op keeps a plain copy of the 係 and the ids of the 職員.

`apply` records the op, clears the redo list and writes the draft; `undo()` runs the inverse, `redo()` applies the op
again (200 at most). Moves are refused, with the reason in the drag ghost and the message line, when a 係 would go
anywhere but under a 課, anything onto a 職員, a node onto itself, below itself, or onto its own parent.

Dragging (tree and chart) and the chart's pan are one `<wcs-pointer-drag target="page">`. What it can grab is a getter
(`dragHandle`): the nodes of the tree while a plan is open, the boxes and the background in the chart, nothing elsewhere.
Its `start` says which node by the `data-id`; each `move` is only remembered, and `<wcs-raf>` (started on drag, stopped
on drop) applies it once a frame — the ghost, the drop target, the valid / refused highlight. The chart's drop target is
the element's `over`. Escape, a pointer the browser takes away (the element's own) or a route change (`dragCancel`)
cancel the drag. A finger scrolls the tree and does not drag in it (`touch-action` on `<org-node>`).

## What each view remembers

| | Remembered | Forgotten |
|---|---|---|
| The plan being edited | which plan was open (`localStorage`, per data-set size) | on switching plan, deleting it, or choosing 現行 |
| Unsaved edits | the plan and its undo / redo history in `localStorage` after every edit; restored on reload, with a message | after a save, after "load theirs" in a conflict, after switching plan (asked first) |
| Selection | the URL; reload, deep links and Back / Forward choose it again and open the tree to it | on a view without `/node/` |
| Open / closed | on the nodes (`open`), shared by 組織ツリー and the plan side of 比較, saved in the draft | on switching plan (a plan opens at 部まで) |
| Search | while typed; nodes shown only for the search close again when it is cleared | clearing the search |
| Chart: fold, zoom, pan, 職員を表示 | for the page's life (fold is on the nodes: `chartOpen`, kept in the draft) | reload (zoom, pan, 職員) |
| Data set | `?size=large` for this tab (`sessionStorage`) | a new tab |

## Checks

```bash
npx @wcstack/lint --strict public/index.html          # 0 errors, 0 warnings, 0 infos
npx @wcstack/lint public/experiments/flat-tree.html
npm install && npm test                               # 15 unit tests
```

The unit tests are the author's: the pure helpers (the data, the move rules, 差分), the state mounted alone with
`@wcstack/testing` (`resolveModule` for its `src`; counts at every depth, moves, refusals, 56 edits of every kind undone
and redone, 差分, the chart layout), and the state's own costs on both data sets, printed. They do not touch what #936
and #937 fixed, and run on `@wcstack/*` 5.0.0-rc.2 from npm.

The e2e spec is [`e2e/tests/org-planner.spec.ts`](../../e2e/tests/org-planner.spec.ts): the author's 14 browser tests
and one on what is around a drag (Escape, a click, the pan),
started against this server with `WCS_LOCAL=1` on ports 9300 + 10 × the worker index — all in Chromium, seven in Firefox
(`@browsers`: the drags in the tree and in the chart, what is around them, the keyboard move, search, a deep link, a save conflict). Every
test fails on a console error.

## What changed on the way in

The app was written on 5.0.0-rc.2. Landing it took out the two workarounds that release/5.0's fixes made unnecessary,
and what the repository runs differently:

- **A tree replaced by one with the same ids is assigned as it is** (#936). Opening a plan, 現行, or a restored draft
  replaces the tree with one whose nodes have the ids of the tree on screen. On rc.2 the rows were matched by id, and a
  recursive getter reading the list while it was being matched left a later sibling's row dead: opening the first 部 then
  printed 95 `The host row of <org-node> was removed.` errors. The author's `setTree()` emptied the list, waited a task
  and assigned the new root, so that every `<org-node>` started over. Now it assigns the root, and each `<org-node>` the
  new tree keeps shows its new object.
- **A deep link's node is chosen by the watch** (#937). `$watch: { "routeParams.id" }` did not run for the router's
  first `typedParams` (a path under an element's first value), so the author's `afterLoad()` read `routeParams.id` by hand
  once the tree had arrived. Now the watch chooses the node; `afterLoad()` only opens the tree down to the chosen node,
  which the watch could not do when it ran before the tree was there.
- **The CDN lines are unpinned**, as every example's are: `https://esm.run/@wcstack/<pkg>/auto` (the author pinned
  5.0.0-rc.2). The page has no CSP. The URLs are on the two pages only, so `WCS_LOCAL=1` rewrites the HTML.
- **The server** is the author's `server/server.js` on `examples/shared/server.js`: the API and the test hooks as written.
  Its port is `PORT` or 3000 (the author's refused anything outside 5860–5879), it listens on every interface, and
  `PUBLIC_DIR` (which served the author's mistake copies instead of `public/`) is gone.
- **The e2e suite** moved into one spec; what it changed is listed at its top: one server per worker instead of one for
  the run, the author's viewport and timeout passed with `test.use` / `test.describe.configure`.
- **Left out**: the author's check script (`wcs-schema check`, the lint) and the schema it generated
  (`wcstack.manifest.json`; the lint reads the state without it), the probes and measurement scripts in `tools/`, the
  mistake copies, the reference copy of the documents and the skill, and the author's README, friction log, list of
  mistakes and life events (their findings are in [docs/seam-apps.md](../../docs/seam-apps.md)).

- **The pointer handling is `<wcs-pointer-drag>`'s** (5.1): the author's `pointerdown` / `pointermove` / `pointerup`
  handlers, the capture, the 5 px, the click swallowed after a drag and Escape are gone from the state.

## What stays the app's own

The author marked three of these `workaround:` in the code; they stay, with the reason.

- **Ctrl+Z / Ctrl+Y are a `document` keydown listener** added in `$connectedCallback` (`workaround:`). Undo has to work
  wherever the focus is — often on `<body>` after a click on the background — and no binding reaches a keydown on
  `<body>`: `data-wcs` on `<body>` is not bound, and the event does not reach a wrapper. A 5.x candidate
  ([v5-direction](../../docs/v5-direction-2026-11.md) §6.6).
- **Focus is moved to a tree item with a retry on up to 10 frames** (`focusTreeItem()`, `workaround:`). The roving
  `tabindex` is state (`focusId`), but `focus()` is DOM work done in the watch on `focusId`, and the `<org-node>` of a
  node whose ancestors open in a later update is not there yet when the watch runs; finding it walks the ancestors'
  shadow roots by `data-id`.
- **A 409's version is read from `error.body` too** (`saveConflictVersion()`, `workaround:`). `<wcs-fetch>` resets
  `value` to `null` on an HTTP error and keeps the body as text in `error.body` (the fetch README, "Field errors from the
  server"); the page reads the response event's `value` first.
- **`$eq` with the bound `**` read, not `$eqPath`**, for `selected` / `focused` / `isCut` / the drop target: `$eqPath`'s
  key path refuses `**` (an error per row at run time; the lint's `wcs/recursion-unsupported` says so since #939). This is
  the form for a recursive getter.
- **One listener on the tree container**, with `composedPath()` to find the node: each `<org-node>` is a scope of its
  own, so `on…#delegate:` in its template would still be one listener per node. The chart (one scope, flat rows) uses
  `onclick#delegate:`.
- **The tree's drop target is found by hand** (`deepTreeHit()`): `<wcs-pointer-drag>`'s `over` does not look into shadow
  trees, and each `<org-node>` is in its parent's. The element tells where the pointer is; the page walks down from there.
- **Parent links, index paths and the visible order are rebuilt by hand** — a `childIds` getter zipped with the union of
  ids, `statePath([0, 3, 1])` for every structural write, `visibleNodes()` for the keyboard: a union has no parent or
  depth, and there is no "write the node with this id".
- **Two components for two trees of one shape**: 現行 is outside the one recursion anchor, so `<base-node>` has getters
  of its own.
- **The chart's drawn window and hidden labels**: painting thousands of SVG `<text>`s is what a pan costs in Chromium,
  not the state ([long-lists §4](../../docs/long-lists.md)).
- **`<org-node>`'s template is one string literal** with no `${…}`: the lint reads a component's template only in that
  form (`wcs/tag-definition-unread` says so since #939).

Known limits, from the author: **drawing thousands of nodes is slow** — すべて開く draws 2,689 `<org-node>` components in
about 4–5 s on a desktop and 46 s on a CPU four times slower, the large set's 11,441 in minutes, while the state's own
work is 13–60 ms; the flat list of `experiments/flat-tree.html` takes a twentieth of the time (the state README,
[Rendering the tree](../../packages/state/README.md#rendering-the-tree)). Two tabs share one draft key, so the tab that
edited last owns the draft a reload restores. The tree's type-ahead reacts to keys with a printable `key` (text entered
through an IME does not reach it). A moved node goes last among its new siblings. The chart's window is recomputed on
pan, zoom and a view switch, not on a window resize. During a search, the twisty of a node shown only for the search
sets `open` to false, which shows no change until the search is cleared.
