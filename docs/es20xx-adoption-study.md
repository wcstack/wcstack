# Recent ES20xx features — an adoption study
<!-- doc-status: record — what was decided or measured at its date; read the code and the READMEs for today's behaviour -->

- **Status**: study, 2026-12-01. Surveys ECMAScript 2024, 2025, and 2026 (plus Stage 4 proposals targeting ES2027 and ECMA-402 additions) against the repository, measures their runtime and bundle-size constraints, and sets a phased adoption plan. What v5 takes was decided on 2026-12-01 (§6).
- **Related**: [v5-direction-2026-11.md](./v5-direction-2026-11.md) (ja), [script-write-checks.md](./script-write-checks.md), [mistake-catalogue.md](./mistake-catalogue.md), [state-bundle-size-analysis.md](./state-bundle-size-analysis.md)
- **日本語版**: [es20xx-adoption-study.ja.md](./es20xx-adoption-study.ja.md)

A scan across all 2,276 source and script files in `packages/`, `protocol/`, `io-core/`, and `scripts/` shows that Import Attributes (`with { type: "json" }`) and ES2023 non-mutating array methods (`toSorted`, `toReversed`, `toSpliced`, `with`, `findLast`) are already in use, while **zero occurrences** exist of ES2024–ES2026 runtime APIs (`Promise.withResolvers`, `Object.groupBy`, `Set` methods, `Iterator` helpers, `RegExp.escape`, `Promise.try`, `Error.isError`, `Uint8Array` Base64/Hex, `Map#getOrInsertComputed`, or `Symbol.dispose`).

This document records where those features genuinely help wcstack, where they hurt (and why), and in what order to adopt them.

---

## 1. Repository constraints and measurements

Three project-specific facts govern every decision below:

### 1.1 CI / tooling Node boundary (Node 22 today)

Root [tsconfig.json](../tsconfig.json#L3-L14) sets `"target": "ESNext"` and `"lib": ["ESNext", "DOM", "DOM.Iterable"]`, whereas `@wcstack/state`'s [build.mjs](../packages/state/build.mjs#L37) and [minify.mjs](../packages/state/minify.mjs#L18) target `es2022`, `vscode-wcs`'s [esbuild.config.js](../packages/vscode-wcs/esbuild.config.js#L10) targets `node22`, and [ci.yml](../.github/workflows/ci.yml#L18) / [e2e.yml](../.github/workflows/e2e.yml#L33) run on **Node 22**.

Probing Node `v22.19.0` directly establishes three availability tiers for code that runs under Vitest, SSR (`@wcstack/server`), or the CLI (`@wcstack/lint`):

| Tier | Runtime availability | Features |
|---|---|---|
| **Now (Node 22 + Baseline browsers)** | Native in Node 22, Chrome 122+, Firefox 127–131+, Safari 17–18.4+ | `Promise.withResolvers`, `Object.groupBy` / `Map.groupBy`, `Set` methods (`difference`, `union`, `intersection`, `symmetricDifference`, `isDisjointFrom`, `isSubsetOf`, `isSupersetOf`), `Iterator.prototype` helpers (`map`, `filter`, `take`, `drop`, `flatMap`, `toArray`, `some`, `every`, `find`, `reduce`, `forEach`), `Array.fromAsync`, `RegExp` `/v` flag, `ArrayBuffer#transfer` / resizable `ArrayBuffer`, `Import Attributes`, `Symbol.dispose` / `Symbol.asyncDispose` |
| **Node 24+ (or feature-detect fallback)** | Native in Chrome 128–136+, Firefox 134–141+, Safari 18.2–18.4+ (STP 250 for `DisposableStack`), Node 24+ | `Promise.try`, `RegExp.escape`, `RegExp` inline pattern modifiers `(?i:...)`, `Error.isError`, `Intl.DurationFormat`, `DisposableStack` / `AsyncDisposableStack` |
| **Node 25/26+ (or progressive enhancement)** | Native in Chrome 140–145+, Firefox 133–144+, Safari 18.2–26.2+, Node 25–26+ | `Uint8Array` `toBase64` / `fromBase64` / `toHex` / `fromHex`, `Map` / `WeakMap` `getOrInsert` / `getOrInsertComputed`, `Iterator.concat`, `Temporal` (Safari still in TP) |

### 1.2 The `@wcstack/state` 20 KiB gzip gate and deflate dictionary inversion

Measuring [core-entry.ts](../packages/state/src/core-entry.ts) in memory through the exact production pipeline (esbuild + [mangle.mjs](../packages/state/mangle.mjs) + terser + `gzipSync` level 9) gives:

| Variant | Raw minified | Gzip (level 9) | Delta vs baseline |
|---|---:|---:|---:|
| Current worktree baseline (`es2022`) | 54,585 B | 20,382 B | — (98 B under 20,480 B limit) |
| Raising esbuild/terser target to `es2024` / `esnext` alone | 54,585 B | 20,382 B | 0 B |
| `Promise.withResolvers()` in [element.ts](../packages/state/src/element.ts#L144-L151) (3 sites) | 54,634 B | 20,403 B | **+21 B** |
| `getOrInsertComputed()` in [engine.ts](../packages/state/src/engine.ts#L68-L103) (replacing `upsert` + 2 sites) | 54,548 B | 20,400 B | **+18 B** (despite −37 B raw) |

Why `getOrInsertComputed` shrinks raw output yet **grows** gzip by 18 B: `.get`, `.set`, and `new Promise` already appear dozens of times in the core's deflate dictionary, whereas `getOrInsertComputed`, `withResolvers`, and `{promise:...,resolve:...,reject:...}` introduce unmangleable property/method literals with high marginal entropy. Furthermore, [engine.ts](../packages/state/src/engine.ts#L68-L75)'s `upsert(m, k, newSet)` passes a shared zero-arg factory rather than allocating a closure per call.

**Rule**: Do not replace compact helpers inside `@wcstack/state`'s core with long-named ES2024–ES2026 built-ins. Apply them in `vscode-wcs` / `lint`, `server`, `testing`, `signals`, `router`, I/O nodes, and state add-ons where they eliminate bugs, improve ergonomics, or strengthen static contracts.

### 1.3 Two sides of adoption: implementation vs. authoring surface

In wcstack, new ECMAScript features matter in two distinct places:
1. **Internal implementation & public headless APIs** (cleaner resource lifecycles, safer binary/error/set handling).
2. **Authoring `<wcs-state>` scripts** — when an application author writes modern ES2024–ES2026 idioms inside `<wcs-state>`, `vscode-wcs` and `@wcstack/lint` must understand them rather than falling silent. Probing `vscode-wcs`'s `acorn` (`^8.18.0`, `ecmaVersion: 'latest'`) confirms that `using`, `await using`, import attributes, duplicate named capture groups, inline regex modifiers `(?i:...)`, and the `/v` flag all parse cleanly today; the remaining gaps are in the AST walkers on top of `acorn`.

---

## 2. High-priority candidates

### 2.1 ES2025 `Set` methods (`difference`, `union`, `intersection`, `symmetricDifference`, `isDisjointFrom`, `isSubsetOf`)

*Availability: Node 22 and Baseline 2024 — ready now.*

1. **Reconciling port and route sets without mutating during iteration**
   - [MidiCore.ts](../packages/midi/src/core/MidiCore.ts#L399-L412) currently iterates `for (const port of this._hookedInputs)` while calling `this._hookedInputs.delete(port)` inside the loop body. Splitting into `this._hookedInputs.difference(wanted)` (unhook) and `wanted.difference(this._hookedInputs)` (hook) removes mutation-during-iteration and makes the symmetric port reconciliation explicit.
   - [showRouteContent.ts](../packages/router/src/showRouteContent.ts#L159-L169) computes routes leaving the active set (`lastRouteSet.difference(routesSet)`), and [Head.ts](../packages/router/src/components/Head.ts#L230-L246) merges tracked head keys across maps (`union`).
2. **Static read/write set algebra in `vscode-wcs` / `@wcstack/lint`**
   - [scriptWriteValidator.ts](../packages/vscode-wcs/src/service/scriptWriteValidator.ts#L124-L160) (`allWrites` / `allReads`) and the upcoming 5.x specification layer ([v5-direction-2026-11.md](./v5-direction-2026-11.md) §4.6 / §6.2: writer tables and batch transition invariants) operate directly on path sets where `union`, `isDisjointFrom`, and `isSubsetOf` express intent directly.
3. **Idiomatic immutable `Set` updates in `<wcs-state>` (`collection-mutation`)**
   - Mutating `this.selected.add(id)` on a `Set` in `<wcs-state>` bypasses the Proxy `set` trap (`collection-mutation` in [mistake-catalogue.md](./mistake-catalogue.md)). Before ES2025, immutable `Set` updates required verbose array spreads; with ES2025, authors can write:
     - Toggle: `this.selected = this.selected.symmetricDifference(new Set([id]))`
     - Add / remove: `this.selected = this.selected.union(new Set([id]))` / `.difference(new Set([id]))`
   - These serve as the direct `Set` counterparts to `toSorted` / `toSpliced` for documentation and future `collection-mutation` diagnostic fix hints.

### 2.2 ES2024 `Object.groupBy` / `Map.groupBy` and ES2025 `Iterator.prototype` helpers

*Availability: Node 22 and Baseline — ready now.*

1. **Closing false negatives in `wcs/getter-row-field-read` ([scriptAst.ts](../packages/vscode-wcs/src/service/scriptAst.ts#L1152-L1196))**
   - `findRowFieldReads` detects getters that read row fields through array callbacks on `this.<list>` (e.g. `this.incomes.reduce((t, row) => t + row.amount, 0)`), where only `incomes` is tracked and an edit to `incomes.0.amount` leaves the getter stale. It already covers ES2023 `findLast`, `findLastIndex`, `toSorted`, `toReversed`, and `toSpliced` via `ROW_CALLBACKS` and `ROW_PRESERVING`.
   - However, two modern forms currently slip past `listOf` and stay silent:
     - **ES2024 grouping**: `Object.groupBy(this.items, (row) => row.category)` and `Map.groupBy(this.items, (row) => row.category)` (reads `row.category` via a static call's second argument rather than a method on `this.items`).
     - **ES2025 iterator pipelines**: `this.items.values().filter((row) => row.active).map((row) => row.amount).toArray()` and `Iterator.from(this.items).map(...)` (`values`, `Iterator.from`, `take`, `drop` are not yet in `ROW_PRESERVING`).
   - Teaching `findRowFieldReads` both forms closes a real diagnostic blind spot before 5.0.
2. **Lazy AST and collection traversal in tooling and DevTools**
   - [pageElements.ts](../packages/vscode-wcs/src/service/pageElements.ts#L96-L105) already exposes `function* nodes(node): Generator<AnyNode>`, which callers can now filter/search lazily via `.filter(...).find(...)` without intermediate array materialization. The same applies to `Map.values()` scans in `vscode-wcs` and [DevtoolsCore.ts](../packages/devtools/src/core/DevtoolsCore.ts), while `Map.groupBy` / `Object.groupBy` simplify grouping diagnostics by code, tag, or state path.

### 2.3 Explicit Resource Management (`Symbol.dispose`, `Symbol.asyncDispose`, `DisposableStack`, `using`)

*Availability: Stage 4 (scheduled for ES2027). `Symbol.dispose` / `Symbol.asyncDispose` are native in Node 22; `acorn` 8.18 parses `using` / `await using`; `DisposableStack` is native in Chrome 134+, Firefox 141+, Safari TP 250, and Node 24+.*

1. **Additive `[Symbol.dispose]` / `[Symbol.asyncDispose]` across `@wcstack/testing`, `@wcstack/signals`, and all 35 `XxxCore` classes**
   - Every headless primitive in wcstack already standardizes on synchronous, idempotent `dispose(): void`:
     - `@wcstack/signals`: `EffectHandle` ([reactive.ts](../packages/signals/src/reactive.ts#L37-L39)), `BoundNode` ([bindNode.ts](../packages/signals/src/bindNode.ts#L410-L418)), `ResourceState`, and `StreamResourceState` ([streamResource.ts](../packages/signals/src/streamResource.ts#L59)).
     - All 35 I/O and policy `XxxCore` classes (`FetchCore`, `WebSocketCore`, `CameraCore`, `AudioGraphCore`, `MidiCore`, `ViewTransitionCore`, …).
     - `@wcstack/testing`: `MountedApp.unmount()` ([mount.ts](../packages/testing/src/mount.ts#L85-L98)) and the async restore function returned by `installDom()` ([installDom.ts](../packages/testing/src/installDom.ts#L34-L45)).
   - Guarding symbol attachment with `if (typeof Symbol.dispose === "symbol")` is 100% backward-compatible, works on Node 22 today, and lets tests and headless consumers write:
     ```ts
     await using _dom = await installDom();
     using app = await mount(html, { bootstrap: [bootstrapState, bootstrapRouter] });
     // Any assertion failure unwinds in LIFO order: app.unmount(), then happyDOM.close() -> restore()
     ```
   - In headless `@wcstack/signals` compositions (`FetchCore` + `bindNode` + `resource`), [bindNode.ts](../packages/signals/src/bindNode.ts#L453-L475) previously needed a `DisposedError` guard because flat teardown disposed `bound` before `resource` aborted. `using` declarations (or `DisposableStack`) enforce LIFO disposal (`resource` aborts first → `bound` detaches listeners → `FetchCore` disposes its lane) by construction.
2. **Multi-step SSR teardown in `@wcstack/server` (once Node 24+ is baseline)**
   - [render.ts](../packages/server/src/render.ts#L375-L405) carries a warning comment from a Cycle 5 bug where `new Window({ url })` threw `TypeError: Invalid URL` between `renderMutex.acquire()` and `try`, leaking the process-wide mutex forever; [render.ts](../packages/server/src/render.ts#L518-L551) also manually runs an 8-step reverse cleanup array so one throwing step cannot skip globals restoration.
   - `await using` on the mutex lease makes the "statement between `acquire` and `try`" hazard impossible. Note one semantic subtlety for `renderInWindow`: `AsyncDisposableStack` chains cleanup exceptions into `SuppressedError` (or rejects if the body succeeded), whereas `renderInWindow` intentionally logs cleanup failures via `console.error` and still returns the rendered HTML; any `AsyncDisposableStack` adoption there should wrap best-effort steps to preserve that contract.

### 2.4 ES2026 `Uint8Array` Base64 and Hex (`toBase64`, `fromBase64`, `toHex`, `fromHex`)

*Availability: Chrome 140+, Firefox 133+, Safari 18.2+, Node 25+.*

1. **Fixing the latent call-stack limit in `@wcstack/router`'s guard loader**
   - [loadGuardHandler.ts](../packages/router/src/loadGuardHandler.ts#L78) encodes inline guard fallback modules with:
     ```ts
     const b64 = btoa(String.fromCodePoint(...new TextEncoder().encode(scriptText)));
     ```
   - Spreading `Uint8Array` into `String.fromCodePoint(...bytes)` passes every byte on the JS call stack, throwing `RangeError: Maximum call stack size exceeded` once `scriptText` exceeds ~65–120 KB. Using `(bytes as any).toBase64?.()` when present — with a chunked loop or `encodeURIComponent` fallback (matching [element.ts](../packages/state/src/element.ts#L33)) on Node 22 — removes both the stack limit and the intermediate string allocation.
2. **Enabling zero-dependency WebAuthn and declarative MIDI hex payloads**
   - [CredentialCore.ts](../packages/credential/src/core/CredentialCore.ts#L28-L31) and [credential-tag-design.md](./credential-tag-design.md) (ja) §0 explicitly defer `publicKey` (WebAuthn) to a dedicated `@wcstack/webauthn` package. Native `Uint8Array.fromBase64(str, { alphabet: "base64url" })` and `u8.toBase64({ alphabet: "base64url", omitPadding: true })` (paired with `PublicKeyCredential.parseCreationOptionsFromJSON` / `parseRequestOptionsFromJSON`) eliminate all hand-rolled Base64URL ↔ `ArrayBuffer` plumbing while keeping zero runtime dependencies.
   - In `@wcstack/midi`, [MidiCore.ts](../packages/midi/src/core/MidiCore.ts#L251-L259) `send()` currently accepts `number[] | Uint8Array`. Accepting hex strings via `Uint8Array.fromHex()` (e.g. SysEx `"f07e7f0601f7"`) lets declarative HTML attributes and JSON states send raw MIDI messages without constructing typed arrays in script.

---

## 3. Medium-priority candidates

| Feature (Edition) | Concrete sites in repository | Assessment |
|---|---|---|
| **`Promise.withResolvers()`**<br>*(ES2024 — Node 22 ready)* | [DefinedCore.ts](../packages/defined/src/core/DefinedCore.ts#L77-L78), [Defined.ts](../packages/defined/src/components/Defined.ts#L220-L224), [RouteCore.ts](../packages/router/src/core/RouteCore.ts#L312-L314), [Router.ts](../packages/router/src/components/Router.ts#L177-L192), [ViewTransitionCore.ts](../packages/view-transition/src/core/ViewTransitionCore.ts#L279-L295), [Fetch.ts](../packages/fetch/src/components/Fetch.ts#L583-L587), [Camera.ts](../packages/camera/src/components/Camera.ts#L338-L340), [Midi.ts](../packages/midi/src/components/Midi.ts#L220-L222), and deferred helpers in `__tests__/` | Flattens executor callbacks (especially `ViewTransitionCore.run()`) and removes nullable `_resolve*` fields across Shells, Router, and tests. **Skip in `@wcstack/state` core** (+21 B gzip). |
| **`RegExp.escape()`**<br>*(ES2025 — Node 24+)* | **14 sites** of `.replace(/[.*+?^${}()\|[\]\\]/g, '\\$&')`: [RouteCore.ts](../packages/router/src/core/RouteCore.ts#L292) (added for #694 on `/c++` and `/v1.0`), state add-ons ([diagnostics.ts](../packages/state/src/features/diagnostics.ts#L1304), [recursion.ts](../packages/state/src/recursion/recursion.ts#L50), [component.ts](../packages/state/src/scopes/component.ts#L161)), and 10 sites in `vscode-wcs` ([forContext.ts](../packages/vscode-wcs/src/service/forContext.ts#L23), etc.) | Safer than custom character-class regexes (also escapes leading digits/letters and `-`). Use `RegExp.escape ?? fallback` while CI runs Node 22; drop the fallback on Node 24+. |
| **`Promise.try()`**<br>*(ES2025 — Node 24+)* | [ViewTransitionCore.ts](../packages/view-transition/src/core/ViewTransitionCore.ts#L371-L378) `_applyNow(mutate)` | Exact 1-to-1 match: runs `mutate()` synchronously in the current turn (unlike `Promise.resolve().then(mutate)`) while turning synchronous throws into rejected Promises. Also a candidate if 5.0's `wc-bindable` applier profile A3 ([v5-direction-2026-11.md](./v5-direction-2026-11.md) §8.7) normalizes command completions outside `state` core. |
| **`Error.isError()`**<br>*(ES2026 — Node 24+)* | **19 sites** of `instanceof Error`, including [RenderCore.ts](../packages/server/src/RenderCore.ts#L62), [ViewTransitionCore.ts](../packages/view-transition/src/core/ViewTransitionCore.ts#L41), [StorageCore.ts](../packages/storage/src/core/StorageCore.ts#L202), [WorkerCore.ts](../packages/worker/src/core/WorkerCore.ts#L399), [element.ts](../packages/state/src/element.ts#L40), and [typeErasure.ts](../packages/vscode-wcs/src/service/typeErasure.ts#L44) | `instanceof Error` fails across realms (Node vs `happy-dom` `Window` in SSR, `<iframe>`s, VM contexts). Progressive `Error.isError?.(e) ?? e instanceof Error` hardens error normalization at near-zero cost. |
| **`Temporal` & `Intl.DurationFormat`**<br>*(Stage 4 / ECMA-402)* | [formats.ts](../packages/state/src/filters/formats.ts#L270-L319) (`date`, `time`, `datetime` filters) | Currently `!(value instanceof Date)` throws `valueMustBeDate`, rejecting `Temporal.PlainDate` / `ZonedDateTime` / `Instant` values (which solve timezone-shift bugs like `city-library` in SSR). Duck-typing `Temporal` objects to delegate to `toLocaleString` in the `formats` add-on adds zero `Temporal` dependency and works even before Safari ships `Temporal` unflagged. |
| **`Map` / `WeakMap` `getOrInsertComputed`**<br>*(ES2026 — Node 26+)* | [input-attribute.ts](../protocol/input-attribute.ts#L17-L28) (synced across I/O nodes), [dom.ts](../packages/signals/src/dom.ts#L185-L196), [AudioGraphCore.ts](../packages/audio/src/core/AudioGraphCore.ts#L457-L460), [builders.ts](../packages/audio/src/core/builders.ts#L73-L84), [Head.ts](../packages/router/src/components/Head.ts#L107-L125) | High readability win for nested WeakMap → Map caches, but requires Safari 26.2+ / Chrome 145+ / Node 26+. Hold off in published browser bundles for one more browser cycle; **do not use in `@wcstack/state` core** (+18 B gzip). |
| **`ArrayBuffer#transfer()` & `Array.fromAsync()`**<br>*(ES2024 / ES2026 — Node 22 ready)* | [worker.js](../examples/counter-assist/public/js/import/worker.js#L21-L35) (`class Grow` doubling typed arrays) and async generator tests | `buffer.transfer(byteLength * 2)` avoids the 2× peak memory spike when growing typed arrays in Worker pipelines. `Array.fromAsync` simplifies collecting `streamResource` / `$stream` test outputs into one line. |

---

## 4. Evaluated and rejected (non-goals)

- **`Float16Array` (ES2025)**: Web Audio API surfaces in `@wcstack/audio` ([builders.ts](../packages/audio/src/core/builders.ts#L59-L69), [limiter.ts](../packages/audio/src/core/limiter.ts#L45-L53)) require `Float32Array` per W3C spec (`WaveShaperNode.curve`, `AudioBuffer`).
- **`Atomics.waitAsync` (ES2024)**: `@wcstack/worker` uses `postMessage` + `Transferable[]`. Requiring `SharedArrayBuffer` forces `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers on the host server, violating wcstack's zero-config principle.
- **`Math.sumPrecise` (ES2026)**: Designed for summing sequences of floats; for `<wcs-raf>`'s running `elapsed` counter, subtracting a segment start timestamp (as `<wcs-timer>` already does) is O(1) and avoids storing frame deltas.

---

## 5. Recommended rollout order

### Phase 1 — Immediate (works on Node 22 + Baseline browsers today, 0 B on `state` core)

1. **`vscode-wcs` / `@wcstack/lint`**: Extend `findRowFieldReads` in [scriptAst.ts](../packages/vscode-wcs/src/service/scriptAst.ts#L1152-L1196) to trace `Object.groupBy` / `Map.groupBy` and `Iterator.prototype` helpers (`.values()`, `Iterator.from()`, `.take()`, `.drop()`).
2. **Explicit Resource Management hooks**: Add guarded `[Symbol.dispose]` (and `[Symbol.asyncDispose]` on `installDom()`) to `@wcstack/testing`, `@wcstack/signals` handles, and `XxxCore` classes. Non-breaking; fits a 5.x minor or 5.0.
3. **`Set` methods & stack-safe guard encoding**: Replace mutating/manual set diffs in `MidiCore`, `router`, and `vscode-wcs` with `Set.prototype.difference` / `union`; replace `String.fromCodePoint(...u8)` in [loadGuardHandler.ts](../packages/router/src/loadGuardHandler.ts#L78) with `(u8 as any).toBase64?.()` + a stack-safe fallback; optionally adopt `Promise.withResolvers` in Router/I/O Shells and tests.
4. **Documentation / diagnostics**: Document `Set#union` / `difference` / `symmetricDifference` as the recommended immutable `Set` update pattern alongside `collection-mutation`.

### Phase 2 — With CI upgrade to Node 24 LTS

1. Unify the 14 regex-escaping helpers on `RegExp.escape`.
2. Simplify `ViewTransitionCore._applyNow` with `Promise.try`.
3. Harden cross-realm error checks (`@wcstack/server`, `@wcstack/worker`, I/O nodes, `vscode-wcs`) with `Error.isError`.
4. Accept `Temporal` date/time objects via duck-typing in `@wcstack/state`'s `formats` add-on ([formats.ts](../packages/state/src/filters/formats.ts#L270-L319)).
5. Evaluate `await using` / `AsyncDisposableStack` (with best-effort error wrapping) for `renderToString` in [render.ts](../packages/server/src/render.ts#L372-L553).

### Phase 3 — Post-Baseline ES2026 / new packages

1. Use `Uint8Array.fromBase64` / `toBase64` (`alphabet: "base64url"`) natively when building `@wcstack/webauthn`, and `Uint8Array.fromHex` if hex SysEx input is added to `@wcstack/midi`.
2. Adopt `Map` / `WeakMap` `getOrInsertComputed` in `protocol/input-attribute.ts`, `signals`, `router`, and `audio` once Safari 26.2+ / Chrome 145+ / Node 26+ enter the supported baseline (keeping `@wcstack/state` core exempt unless measured).

---

## 6. What v5 takes (decided 2026-12-01)

5.0 is made from the catalogue's design-out, breaking items and adds no feature ([v5-direction-2026-11.md](./v5-direction-2026-11.md) §1, §8.1, Japanese). 4.x closed with 4.34 and main takes patches only, so a fix that breaks nothing goes to release/5.0 or to 5.x. The author's decision (v5-direction §8.19):

- **The Node floor**: the packages that run on Node (`@wcstack/server`, `@wcstack/lint`, `@wcstack/typescript`, `@wcstack/testing`) declare Node 22 or later in 5.0 (`engines`; [migration-v5.md](./migration-v5.md#node-22)). They may use what Node 22 has of §1.1's first tier. No floor is set for the packages for the browser (state still builds for es2022).
- **In 5.0** (nothing breaks):
  1. §2.4 item 1: the router's guard loader turns the bytes into a string in chunks on its `data:` URL path (not `toBase64`, so Node 22 and today's browsers take the same path).
  2. §2.2 item 1: the lint's `wcs/getter-untracked-read` (its list form) reads `Object.groupBy` / `Map.groupBy` / `Array.from` given the list, and an iterator's methods on the rows (`values()`, `Iterator.from()`, `take`, `drop`, `toArray`).
  3. §2.1 item 3: the state README has a "Sets and Maps" section, with `new Set([...s, id])`, which works everywhere, beside ES2025's methods that return a new `Set` (`union` / `difference` / `symmetricDifference`). The catalogue's `collection-mutation` fix names them too.
- **For a 5.x minor** (features): §2.3's `[Symbol.dispose]` / `[Symbol.asyncDispose]`, §3's `Temporal` in the formats, §2.4 item 2 (WebAuthn, MIDI hex).
- **Not done**: replacing code in the state core (§1.2), and replacing browser code with ES2024+ APIs for readability alone — that raises the floor or keeps two paths. The 4.x practice is to use a newer API where it improves behavior, with a fallback (`moveBefore()`, the Navigation API).

Found after the study:

- §1.2's figures are of the tree before the delegation change. After the 5.0 work, `core.min.js` is 20,180 B (300 B under the limit). The rule stands.
- In §1.1's first tier, `Symbol.dispose` / `Symbol.asyncDispose` and the iterator helpers came late to Safari's stable releases (the iterator helpers in Safari 18.4) and are not Baseline "widely available" yet. §2.3's guarded form is the right one.
- In §2.1 item 1, MidiCore deletes the current element inside its `for...of`, which the spec makes safe (a Set's iteration survives deletion): a matter of reading, not a bug.
