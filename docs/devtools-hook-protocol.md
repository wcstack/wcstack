# DevTools hook protocol design (devtools-hook-protocol)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

- Status: **v1 implemented (2026-07-14)** — the UI side is [devtools-tag-design.md](devtools-tag-design.md) (ja).
  Implementation: runtime side = packages/state/src/devtools/ (the bridge plus five instrumentation points),
  consumer side = packages/devtools/src/protocol/. Every acceptance gate in §7 passed
  (state 1747 tests / jsfb-verify identical before and after instrumentation / a zero-residue test after detach).
  §9's G-R was demonstrated through an edit round trip in the real-browser e2e (devtools-smoke.mjs);
  G-P was left passing straight through with no measured problem (absorbed by the rAF merge on the UI side).
- Where this sits: a normative protocol for **compensating for weak static inspectability with runtime
  inspectability**. It is the fourth protocol document after wc-bindable / command-token / event-token, and
  the only point of contact between the UI (`<wcs-devtools>`) and the runtime (state, and signals in future).
- Scope decisions (user's call, 2026-07-14):
  - A: proceed as far as Phase 1 (hook implementation plus the overlay UI)
  - B: ship it as an in-page overlay (a browser extension is deferred to a Phase 3 decision)
  - C: v1 covers **state plus its wiring (binding / token)** only; signals gets a reserved namespace and nothing more
- **日本語版**: [devtools-hook-protocol.ja.md](./devtools-hook-protocol.ja.md)

## 0. In one line

The runtime holds instrumentation points that cost **one branch when no hook is attached**, and every ledger,
formatting concern, and piece of UI for inspection lives on the hook consumer (devtools) side.
There is exactly one point of contact: `globalThis.__WCSTACK_DEVTOOLS_HOOK__`. It does not depend on module
identity (even where a CDN leaves several copies of state on the page, each copy registers as its own source).

---

## 1. Design principles (normative)

1. **detached zero-cost**: with no hook attached, the cost of each instrumentation point MUST NOT exceed
   one null check. No allocation, string formatting, or closure creation while detached.
   Precedent: the call-time check plus early return in signals' `dev.ts`.
2. **Ledgers live on the hook side**: the runtime keeps no permanent ledger for enumeration (the lesson of
   the event-ledger leak: [state-append-clear-cost], where a missed detach held DOM forever). The one
   exception is the state element registry of §4.1 (a handful of elements, deleted on disconnect, bounded by the DOM).
3. **Two layers, push plus pull**: changes flow as events (push), and the state of the world at attach time is
   taken through a snapshot API (pull). Late attachment works as far as those two layers reach (§6).
4. **The protocol carries only values that do not cross a module boundary**: an event payload **may contain
   live references** to runtime-internal objects (IBindingInfo and the like) — same realm, overlay assumed,
   the direct consequence of decision B. But a consumer MUST NOT mutate the internals of a participant.
   Turning this into a browser extension later means adding a serialization layer on the devtools side (no protocol change).
5. **Separating inspected from inspector**: the DevTools UI itself runs on wcstack (dogfooding), but has to be
   able to exclude itself from what is inspected (the ignore mechanism of §5).
6. **Inert under SSR**: where `inSsr()` is true, the bridge creates no global and emits no events.

## 2. The global and the handshake

```ts
// both sides acquire it create-if-missing (independent of load order)
interface IDevtoolsHookRegistry {
  readonly version: 2;                       // the protocol version. v2 removes the name dimension (one state tree per root — docs/state-mount-design.md); an additive change does not raise it
  readonly sources: Map<string, IDevtoolsSource>;
  register(source: IDevtoolsSource): void;   // runtime → registry
  unregister(sourceId: string): void;
  addListener(l: IDevtoolsListener): () => void;  // devtools → registry. The return value detaches
}

interface IDevtoolsListener {
  onSourceRegistered?(source: IDevtoolsSource): void;
  onEvent?(sourceId: string, event: DevtoolsEvent): void;
}
```

- The global name: `globalThis.__WCSTACK_DEVTOOLS_HOOK__`.
- Creation rule: whichever side references it installs a minimal implementation with `??=`.
  **The registry implementation is embedded in both sides** (the state-side bridge and the devtools-side
  client each carry a minimal implementation of the same spec; first one wins).
  Keep the implementation to about 30 lines, and on a version mismatch `console.warn` and let the newer one
  *not* win (first-wins is fixed; behavior is never swapped out).
- When the runtime registers: state registers once inside `bootstrapState()`.
  The sourceId is `"state:" + a random UUID` (reusing `getUUID`). Where a page has N module copies of state,
  there are N sources — that is the normal case (§5).
- **The shape of the hot path**: the bridge holds a module-local `let sink: ((e) => void) | null`.
  When the listener count crosses 0↔1+, the registry swaps it by calling each source's `_setSink()`.
  An instrumentation point is nothing but `sink !== null && sink(...)` (the implementation form of principle 1).
  Constructing the event object also happens inside the `sink !== null` check.

## 3. The Source interface (the pull API)

```ts
interface IDevtoolsSource {
  readonly id: string;
  readonly kind: "state";        // v1. "signals" is reserved (§8)
  readonly packageVersion: string;
  // --- pull ---
  getStateElements(): IStateElementSummary[];   // the origin of the attach-time snapshot
  keys(rootNode: Node): string[];            // enumerating top-level keys (the origin for drawing the state tree)
  read(rootNode: Node, path: string, indexes?: number[]): unknown;
  write(rootNode: Node, path: string, value: unknown, indexes?: number[]): void;
  overlays(rootNode: Node): IMountOverlaySummary[]; // v2: mount records on this tree (marker #m<id>, mount table, delta, private/getter keys — the D20 overlay address space made visible)
  // NOTE: consumed by the @wcstack/devtools State pane since 2026-09-05 (an
  // "Overlays" section under the selected tree's key list — the one visible
  // surface for mount private keys and getters, which live in the overlay
  // address space and never appear in keys()/read()). The UI calls it as
  // optional: a runtime without overlays() (pre-v2 state) hides the whole
  // section, and an empty array renders no heading either.
  // v2 addendum (additive, requirements D17 — the version stays 2): the keyed
  // subscriptions ($eq / $eqPath / $eqIndex) of this tree, one summary per path.
  // A subscription is a dynamic change in the dependency graph, so it is pulled
  // here rather than pushed as an event (§4.6) — rendering 10,000 rows would
  // otherwise emit 10,000 events. Counted at call time; no reference to the ledger
  // is returned. Empty when no $eq-family call has run on this tree. Runtimes
  // before @wcstack/state 3.0 lack this member; call it as optional (the
  // @wcstack/devtools State pane then hides its "Keyed selection" section).
  keyedSubscriptions(rootNode: Node): IKeyedSubscriptionSummary[];
  // v1 addendum (additive): the SET of declared-level bindings, enumerated by the
  // runtime's own canonical parser. Sources: attributes + comment anchors in the
  // live DOM (spread expanded from the live wcBindable; undefined elements stay
  // "spread"), plus structural-template contents resolved as the transitive
  // closure of fragment UUIDs reachable from anchors under rootNode — the area a
  // DOM re-scan can never see, without leaking other roots' or torn-down views'
  // fragments. Deduplicated by declaration tuple: rendered row clones do NOT
  // multiply entries (instance granularity belongs to the binding ledger).
  // Known blind spot: top-level text bindings vanish from the DOM once binding
  // start swaps their comment anchor for a text node, so after activation they
  // appear only in the binding ledger (and in neither, on late attach — §6).
  // Old runtimes may lack this member; call it as optional.
  getDeclaredBindings(rootNode: Node): IDeclaredBindingInfo[];
  // --- internal (registry only) ---
  _setSink(sink: ((e: DevtoolsEvent) => void) | null): void;
}

// v2: summary of one mount record (element of overlays() — D20 made visible).
interface IMountOverlaySummary {
  readonly marker: string;        // the reserved segment (`#m<id>`, D20)
  readonly componentTag: string;  // mounted component tag name (lowercase)
  readonly stateProp: string;
  // the mount table: inner prefix ("" = the root entry) → outer path
  readonly mountTable: readonly { readonly inner: string; readonly outer: string }[];
  readonly delta: number;         // Δ for `$n` correction (wildcards in the root prefix)
  readonly privateKeys: readonly string[]; // own data keys living in the overlay space
  // Added with overlay exports. Use summary.exports ?? [] with older v2 runtimes.
  readonly exports: readonly string[];    // public accessor paths at the mount instance's wildcard depth (e.g. users.*.display)
  readonly getterKeys: readonly string[];  // getter keys carried on marker paths
}

// v2 addendum: the keyed subscriptions on one path (element of keyedSubscriptions() — D17).
interface IKeyedSubscriptionSummary {
  readonly path: string;       // the first argument of $eq / $eqPath / $eqIndex (the path holding the selection)
  readonly tracked: boolean;   // the path is a getter or under one, so the call fell back to a tracked read:
                               // every getter that reads it re-evaluates when it changes
  readonly rows: number;       // per-row subscriptions ($eq / $eqPath, the outer levels of $eqIndex, getters outside rows)
  readonly keys: number;       // distinct keys those subscriptions use
  readonly lists: number;      // list-level watchers of $eqIndex's innermost level (no per-row subscriptions)
  readonly lastValue: unknown; // the value last seen at path (at registration or write), undefined if none; raw (principle 4)
}

interface IStateElementSummary {
  readonly rootNode: Node;
  readonly element: Element;          // a live reference to <wcs-state> (principle 4)
  readonly paths: {
    list: ReadonlySet<string>; element: ReadonlySet<string>;
    getter: ReadonlySet<string>; setter: ReadonlySet<string>;
  };
  readonly commandTokenNames: ReadonlySet<string>;
  readonly eventTokenNames: ReadonlySet<string>;
  readonly staticDependency: ReadonlyMap<string, readonly string[]>;
  readonly dynamicDependency: ReadonlyMap<string, readonly string[]>;
  // v1 addendum (additive): the `$watch` declaration keys (null when undeclared) —
  // the declared side of wiring coverage. Old runtimes may not have the field.
  readonly watchPaths: ReadonlySet<string> | null;
  // v1 addendum (additive): list paths declared in `$listKeys` (null when undeclared) —
  // paired with paths.list to judge the wildcard row watch list-write prerequisite.
  readonly keyedListPaths: ReadonlySet<string> | null;
}

// v1 addendum: one declared-level binding (element of getDeclaredBindings). The
// canonical parser's result flows through as-is — filters are readable as the
// structural subset { filterName, args, literals? } of the runtime's IFilterInfo.
interface IDeclaredBindingInfo {
  readonly node: Node | null;   // null for origin "fragment" (no live-DOM node exists)
  readonly propName: string;
  readonly statePathName: string;
  readonly bindingType: string;
  // `literals` is the *typed* value of each argument beside its source text `args`
  // (requirement B9). The filter key is built from `literals ?? args`, and eq / ne /
  // defaults compare against it — a source that passes only `args` type-checks while
  // the key silently degenerates (`"1"` and `1` collapse onto one key), so the
  // literals the canonical parser attaches MUST be carried through.
  readonly inFilters: readonly { filterName: string; args: readonly string[]; literals?: readonly unknown[] }[];
  readonly outFilters: readonly { filterName: string; args: readonly string[]; literals?: readonly unknown[] }[];
  readonly origin: "attribute" | "comment" | "fragment";
  // The source text. Structural-directive anchors carry the registry UUID (the
  // original text no longer exists in the DOM); fragment entries carry "".
  readonly raw: string;
}
```

- `keys` returns the top-level keys excluding methods, anything starting with `$`, and keys containing a
  wildcard (that the typeof access used to detect a method runs a getter once is by design; a getter that
  throws out of context is treated as "the key exists"). Where IStateElementSummary's paths hold only paths
  that have been bound, this takes every declared data surface as its origin.
- `read` / `write` go through `stateElement.createState("readonly" | "writable", cb)`. So **a write travels the
  ordinary reactive pipeline (set trap → enqueue → drain)**, which makes an edit from DevTools follow exactly
  the same path as a set from user code (no separate path is built).
- On the side effects of `read`: a get on the readonly proxy does not pollute the dependency graph as long as
  it is outside a dependency-tracking scope (a call that is neither during binding application nor inside
  `$updatedCallback`). During implementation, re-confirm the conditions under which `trackDependency` fires,
  and if a polluting path is found, switch to the internal plain-read API (calling `getByAddress` directly)
  (implementation gate G-R, §9).
- Reading a wildcard path is made concrete with `indexes` (the same semantics as `$resolve`).

## 4. Instrumentation points on the state side (the hooks v1 adds)

The files changed and the firing points. All go through §2's `sink` and conform to principle 1.

> **This section describes the @wcstack/state 3.x runtime**; the file links point to it at the v3.5.4 tag. The 4.0 engine speaks the same protocol (v2) from one add-on, [`packages/state/src/devtools/devtools.ts`](../packages/state/src/devtools/devtools.ts) (`features/devtools`): it builds the same summaries and events from its own bookkeeping, takes the binding ledger after every drain and reports the difference as `state:binding-added` / `state:binding-removed`, and reports the bindings already there to a DevTools that attaches late (§6).

### 4.1 Make the state element registry enumerable

- Keep the WeakMap in [stateElementByName.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/stateElementByName.ts) and
  **add a parallel `Set<IStateElement>` (module-local)**. Add on register, delete on unregister
  (`State.ts`'s disconnectedCallback → `setStateElementByName(…, null)`).
- This is the one always-on ledger (the explicit exception to principle 2). Its size is bounded by the number
  of `<wcs-state>` elements and entries are always deleted on disconnect, so it cannot leak. It is the substance
  of `getStateElements()`.
- Events: `state:element-registered` / `state:element-unregistered`,
  payload = `{ name, rootNode, element }`.

### 4.2 The write log

- Fires in [setByAddress.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/proxy/methods/setByAddress.ts) **after** the same-value guard
  (actual writes only).
- payload = `{ absoluteAddress, value, oldValue, hasOldValue }` (the `absoluteAddress` carries the
  stateElement, path and listIndex — in v2 the state-element reference is the identity).
  `oldValue` is meaningful only where the guard already obtained it (a primitive with the guard on).
  It MUST NOT perform an extra get for reference types (protecting the hot path).
- The swap path (`_setByAddressWithSwap`) goes through the same point, so it needs no separate handling.

### 4.3 The update batch (drain)

- Uses the existing `registerUpdateBatchListener` in [updater.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/updater/updater.ts)
  as-is. **Zero runtime changes.**
- The bridge registers on attach and unregisters on detach (hanging off it as a consumer of the same standing
  as the `$streams` listener).
- Event: `state:update-batch`, payload = `{ addresses: ReadonlySet<IAbsoluteStateAddress> }`.
- **Ordering**: drain listeners run in ascending priority, and devtools uses
  `DEVTOOLS_LISTENER_PRIORITY` (0) — **ahead of** `$watch` (10) and the `$streams` restart (20).
  `state:update-batch` observes *what landed in this batch*, so it should report the raw set before
  watch handlers and restarts add their side effects. Omitting the priority would default to 0 and
  give the same result, but that would be a coincidence; the constant in `define.ts` pins the intent.
- Event: `state:render-chain-limit` (additive, #338), payload = `{ maxDepth, paths }` (4.0 adds `stateElement`, §4.3.2), emitted once
  when a chain of writes made *while applying bindings* (a row element's initial sync, a
  `$renderedCallback` write) exceeds `MAX_RENDER_CHAIN_DEPTH` (100). That batch's bindings are not applied;
  values are not rolled back (same stance as `propagation:hop-limit`). `paths` are the batch's paths,
  deduplicated. Writes from `$watch` / `$scan` carry the chain over, so a cycle that goes through them
  is stopped by this limit too (#353). It is emitted once per chain: when the listeners of the batch
  that was cut off still hand the chain on, the batches that follow are not applied and not reported.
  The 4.0 engine (`packages/state`) also sends it, with `maxDepth: 32`, when one drain does not
  settle within `MAX_DRAIN_PASSES` (32) passes (an element that writes back synchronously when a
  binding sets it), once per chain as well. In 4.0, `paths` lists the paths of the work that was
  dropped (the bindings and lists that would have been applied next), deduplicated.

### 4.3.1 `$watch` failures

`$watch` **swallows handler exceptions itself**, so that one user error cannot take down the drain and
the `$streams` restarts along with it ([state-watch-hook-design.md](./state-watch-hook-design.md) §7-1).
That means a failure never surfaces unless someone is watching the console. These events are the one
place it becomes visible.

- Event: `state:watch-error`,
  payload = `{ phase: "prime" | "evaluate" | "handler", path, error }` (4.0 adds `stateElement`, §4.3.2).
  `phase` says where it threw — `prime` is the evaluation at connect, `evaluate` is resolving `cur`
  (forcing a watched getter), `handler` is the handler body. A getter failure and a handler failure
  are fixed differently, so they are not collapsed into one.
- Event: `state:watch-chain-limit`, payload = `{ maxDepth, paths }` (4.0 adds `stateElement`, §4.3.2), emitted once when a watch-rooted
  write chain is cut off at the depth limit. Values and DOM are not rolled back (same stance as
  `propagation:hop-limit`). `$streams` restarts count as links too, so a chain through restarts
  (including streams whose `args` read each other) is reported even when no `$watch` is active.
- Event: `state:watch-fired` (v1 addendum, additive — the event reserved in
  [state-watch-hook-design.md](./state-watch-hook-design.md) §11), payload = `{ path, stateElement? }`,
  emitted immediately before each handler invocation. It deliberately carries **no values** —
  detecting "declared but never fired" needs only the fact of firing, and values would put a
  serialization cost on the hot firing path. Together with `IStateElementSummary.watchPaths`
  (declared side) this is the measured side of wiring coverage.
  `stateElement` (v2 addendum 2026-09-05, additive/optional) identifies the firing tree, so a
  consumer can keep the measured ledger per tree on pages where several trees declare the same
  watch path. Old payloads lack the field — a firing without it cannot be attributed to a tree,
  and the consumer MUST keep it in the aggregate for every tree's query (a gap in the data must
  not become a gap in the report; same stance as the wiring ledger's stateElement scoping).
- Summary field: `IStateElementSummary.keyedListPaths` (v1 addendum, additive) — the set of list
  paths declared in `$listKeys` (`null` when none). **List writes** reach a wildcard row watch only
  when the list is either bound by a `for` (visible in `paths.list`) or declared in `$listKeys`
  ([state-watch-hook-design.md](./state-watch-hook-design.md) §6-3); explicit-index writes
  (`$resolve` / `items.0.price` assignments, once `$getAll` has materialized the listIndex ledger)
  can fire it regardless, so the prerequisite governs the list-write path only. Consumers need both
  sides to judge it exactly. Only the paths are exposed — key specs (strings/functions) never cross
  the boundary. The prerequisite is the 3.x runtime's: a 4.0 runtime (`packageVersion` 4 or later)
  keeps the lists a row watch ranges over synced itself and fires it without a `for` or `$listKeys`,
  so a consumer judges the prerequisite only for an older runtime (`@wcstack/devtools` does so).
- All are constructed only inside `devtoolsSink !== null` (cost rule §1-1).

### 4.3.2 Silent wiring failures

Two failures used to be invisible to a consumer: a wired path that does not resolve at all, and a
binding that throws while applying. Both are now reported and the runtime continues, which means the
console is the only other place they appear.

- Event: `state:path-unresolved` (v1 addendum, additive),
  payload = `{ source: "binding" | "watch", path, missingSegment, stateElement? }`, emitted once per
  (state element, path) when binding establishment (or a `$watch` declaration) proves the path cannot
  resolve. 4.x adds `source: "postUpdate"` (a `$postUpdate` path, 4.4) and `source: "getter"` (a path a getter
  read, beside a near name, 4.4); a consumer shows an unknown source as it is. The check **under-approximates**: a getter's return value, a `null` parent and a mapped
  `bind-component` child stay silent. Up to 4.20 the rows of a list a getter returns and the rows of an
  empty list did too. Since 4.21 the runtime checks a getter list's rows (a field reported only beside a
  near name, as for a data list), and checks a path under an empty list again once the list has rows.
  So the absence of this event is not proof of correctness
  ([pathDiagnostics.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/pathDiagnostics.ts) in 3.x,
  [diagnostics.ts](../packages/state/src/features/diagnostics.ts) in 4.x).
  `stateElement` (4.0 addendum, additive/optional) is the tree (the state element) whose binding or
  `$watch` has the path. A consumer matches a report to a wiring row by the path as reported and the
  tree; `@wcstack/devtools` 4.21 does this for its `unresolved` mark. A 3.x payload lacks the field, so
  a consumer matches it by the path and the runtime that reported it (the registered source) alone.
- Event: `state:binding-apply-error` (v1 addendum, additive),
  payload = `{ path, bindingType, error }`, emitted when applying one binding throws. The
  runtime isolates the failure so the rest of the batch, `$updatedCallback` and the drain listeners
  still run — same stance as `state:watch-error`, and same reason for existing: an isolated failure
  that nobody can see is indistinguishable from no failure.
- **`stateElement` in 4.0.** The 4.0 runtime puts `stateElement` on every event the engine and its add-ons notice:
  `state:watch-fired`, `state:watch-error`, `state:watch-chain-limit`, `state:render-chain-limit` and
  `state:path-unresolved`. They hand these events to the source with the engine they came
  from, and the source adds the engine's element, building the payload only while a consumer is
  attached ([devtools.ts](../packages/state/src/devtools/devtools.ts)). `state:binding-apply-error`
  does not carry it. The field is additive and optional, as for `state:watch-fired`: a consumer reads it
  when it is there, and keeps an event without it for every tree.

### 4.4 Growth and shrinkage of the binding ledger

- Firing points go into `addBindingByAbsoluteStateAddress` / `removeBindingByAbsoluteStateAddress` /
  `clearBindingSetByAbsoluteStateAddress` in
  [getBindingSetByAbsoluteStateAddress.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/binding/getBindingSetByAbsoluteStateAddress.ts).
- Events: `state:binding-added` / `state:binding-removed`,
  payload = `{ absoluteAddress, binding /* a live IBindingInfo reference */ }`.
  Clear is `state:binding-cleared`, `{ absoluteAddress }`.
- The devtools side builds the node⇔binding⇔path ledger from these. **The runtime holds no ledger.**

### 4.5 Token emission (command / event)

- Thinly override `emit` in [CommandToken.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/command/CommandToken.ts) and
  [EventToken.ts](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/event/EventToken.ts) (`sink && sink(...)` → `super.emit(...)`).
- The external protocol specs (command-token-protocol / event-token-protocol) are unchanged.
- Event: `state:token-emit`,
  payload = `{ kind: "command" | "event", tokenName, args: unknown[], subscriberCount, stateElement? }`.
  An emit with `subscriberCount === 0` flows through as-is, as a "blank shot" — the point being to make the
  pre-whenDefined blank-shot command race that raf ran into **visible on the timeline**.
  `stateElement` (v2 addendum 2026-09-05, additive/optional) identifies the owning tree — the token
  registries bake it in at creation, so tokens constructed outside a registry (and old runtimes) emit
  without it. As with `state:watch-fired`, a consumer keeps unattributed emits in the aggregate for
  every tree's query instead of dropping them.

### 4.6 Instrumentation v1 does not do

- Tracing gets (reads): an order of magnitude more volume, straight into the hot path. Not doing it.
- Events for dynamic changes in the dependency graph: pull suffices (`IStateElementSummary.staticDependency`
  and the rest). Keyed subscriptions follow the same rule: `keyedSubscriptions(rootNode)` (§3) rather than a
  `state:keyed-subscribed` event.
- `$streams`: status/error ride on 4.2/4.3 **as ordinary paths** through `$streamStatus.*` and the like, so no
  dedicated event is needed (reusing the reactive exposure that is already designed).

## 5. Several sources, and excluding oneself

- Where a page has several copies of state (the accident of mixing CDN `.`/`.dom` entries, or a copy that
  devtools itself brings in) → each is its own source. The UI shows tabs/filters per source.
- **Excluding oneself**: devtools knows the sourceId of the runtime its own UI uses — catching the register of
  the module it imported through `onSourceRegistered` is ambiguous once the same version has been deduped.
  As a reliable mechanism, rather than an implicit marker such as
  `globalThis.__WCSTACK_DEVTOOLS_IGNORE_NEXT__` set **before** registration, the
  **reserved state-name prefix `"wcs-devtools"`** is made normative:
  - the name of a `<wcs-state>` that devtools creates MUST begin with `wcs-devtools*`
  - the UI excludes elements, addresses, and events with that prefix from display by default
  - as a second net, it also tests whether `rootNode` is contained under the `<wcs-devtools>` ShadowRoot

## 6. How far late attachment works (an explicit limitation)

The information available at attach time splits into two layers. **The difference is by design, and is surfaced in the UI.**

> This limitation is the 3.x runtime's. The 4.0 runtime keeps no ledger either, but it can list its bindings: when a DevTools attaches, it reports every binding there as `state:binding-added`, so a late attach sees the live ledger too.

| Information | Loaded first | Attached late |
|---|---|---|
| the element list, the state tree, reading and writing values | ✓ | ✓ (4.1's registry plus pull) |
| the update batch / write / token timeline | ✓ | ✓ (from attach onward only) |
| **the binding ledger (internal objects)** | ✓ (accumulated from 4.4's events) | ✗ — the past cannot be reconstructed |
| the declared wiring view (the element⇔path correspondence) | ✓ | ✓ (substituted by **re-scanning the DOM**) |

- Why it cannot be reconstructed: the cache of the binding ledger's key `IAbsoluteStateAddress` is a two-level
  WeakMap in [AbsoluteStateAddress.ts:4](https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/address/AbsoluteStateAddress.ts#L4) and is
  **not enumerable**. Making it enumerable would change GC lifetimes, so that is rejected.
- The substitute, re-scanning the DOM: `data-wcs` attributes and `<!--wcs-*-->` comments remain in the DOM after
  bindings are built, so the devtools side can assemble a **declaration-level wiring view** with the equivalent
  of `bindTextParser` (or by importing that same parser). It is shown with a "declared" badge to distinguish it
  from entries originating in live bindings (details in tag-design §UI).
- The recommended path: on a late attach, the UI states that "a full live wiring view needs a reload" and offers
  a one-click reload (`location.reload()` — devtools comes in through a `<script>`, so after the reload it is
  loaded first).

## 7. Cost verification gates (implementation acceptance criteria)

1. In the detached state, the measurements of `e2e/bench/jsfb-verify.mjs` (append / swap / clear / select) match
   the pre-instrumentation numbers within noise (the threshold for calling it a regression follows that driver's
   existing practice).
2. After attach → detach, no residual reference remains on the bridge side (sink nulled, the updater listener
   removed, the devtools-side ledger cleared). Preventing a repeat of the event-ledger leak.
3. The registry of 4.1 reliably shrinks on disconnect (a test adding and removing elements in a round trip).

## 8. The signals reservation (handover to Phase 2)

- `IDevtoolsSource.kind: "signals"` and the event namespace `signals:*` are reserved.
- Why it is deferred (the grounds for keeping it out of v1): a signal / computed / effect is **anonymous**, and
  without designing an identifier API (`signal(v, { name })` or similar) on the signals side first, the display
  reads "Signal #47" and is worthless. Since it entails a change to the API surface, it is an independent design
  decision (connecting to the [signals-migration-plan.md](signals-migration-plan.md) (ja) line).
- The expected correspondence when signals implements it: source pull = the list of root signals (the owner
  tree); push = write / recompute / effect-run. Independent of `dev.ts`'s `__WCS_DEV__`
  (dev.ts = warnings, hook = inspection; the two are not merged).

## 9. Open gates

- **G-R (side effects of read)**: verifying at implementation time that §3's readonly read pollutes neither the
  dependency graph nor the cache. Where it does, switch to reading `getByAddress` directly.
- **G-P (the granularity of binding events)**: a bulk list update makes binding-added/removed fire in bursts.
  Whether the devtools-side ring buffer can absorb it, or the bridge needs microtask aggregation, is decided by
  benchmark at implementation time (passing straight through is the default; aggregation is deferred as it adds
  complexity).
