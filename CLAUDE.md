# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

This file states the current state and the invariants. What each release changed belongs in `CHANGELOG.md` and `docs/state-engine-rewrite/v4-remaining.ja.md`: when a release changes a number or a fact here, replace it — do not append its history.

## Language

ユーザーへの応答は常に日本語で行うこと。

- Code, identifiers, and commit messages are in English.
- Source comments are mixed English / Japanese — follow the language of the surrounding file.
- Test descriptions are written in Japanese.

## Project Overview

**wcstack** (Web Components Stack) is a monorepo of focused TypeScript packages for building Web Components-based SPAs. The design philosophy is standards-first (Custom Elements, Shadow DOM, ES Modules, Import Maps), zero-config, buildless, with zero runtime dependencies (the exceptions are `@wcstack/server`, which depends on `@wcstack/state`, `@wcstack/happy-dom` and `acorn`, and the private `@wcstack/mcp`, a Node tool that depends on the MCP SDK and the wcstack packages it hosts). Each package is a self-contained custom element (or core utility) that can be dropped onto a page via CDN/Import Map and composed like LEGO bricks.

**`@wcstack/state` is the 4.0 engine**, rewritten on the `research/state-engine` branch (developed there as `packages/state-next`, which is gone) and released as 4.0.0. Everything specific to it is in [The `@wcstack/state` 4.0 engine](#the-wcstackstate-40-engine).

## Repository Layout

- `packages/` — one directory per package (see Monorepo Structure).
- `protocol/` — canonical sources of the cross-package protocols (`wc-bindable`, `wc-bindable-reader`, `upgrade-properties` + its test, `transition-runner`, `binder`, `ssr-snapshot`, and `define-element` + its two tests — the tag registration every package that defines tags goes through, which warns once when another copy of the package defined them first). `scripts/sync-protocol-types.mjs` copies them into `packages/<pkg>/src/protocol/` (the tests into `__tests__/`).
- `io-core/` — canonical IO-core helpers (`operation-lane`, `platform-capability`, `reconnect-wait`). `scripts/sync-io-core.mjs` copies them into `packages/<pkg>/src/core/`.
- `test-support/` — test code several packages import straight from their `__tests__` (`io-patterns/`: the explorer of the Cores' exhaustive suites). It is not copied and never imported by `src/`; a change there selects every package that imports it (`scripts/verify.mjs`).
- `config-templates/` — canonical `rollup.config.js`. `scripts/sync-package-configs.mjs` writes the `@wcstack/*` copies; packages in its `DEVIATIONS` keep a hand-written file (or none, like `lint`), and `packages/wcstack` (a hand-kept copy) and `packages/vscode-wcs` are outside the sync.
- `scripts/` — the sync scripts, `sync-readme-agents-banner.mjs` (the AI-agents line under each package README's H1), the `@wcstack/state` size / coupling gates (`check-state-*.mjs`), `gate-changes.mjs` (what a change does to the gates' inputs), `verify.mjs` (CI's package selection, and a local run of its checks), `conformance-*.mjs`, `generate-sri.mjs`, and `audit-state-*` measurement tooling.
- `e2e/` — Playwright real-browser tests over the local `packages/*/dist` (own `package.json`; `.github/workflows/e2e.yml`).
- `REVIEW.md` — what a review of a change looks for, what it skips and when it stops. `docs/SECURITY.md` — the threat model: what is trusted, what wcstack guarantees, what it leaves to the page. Judge a security finding against it.
- `examples/`, `docs/` — see below. `CHANGELOG.md` follows Keep a Changelog; `packages/vscode-wcs` keeps its own.

Generated copies carry a do-not-edit banner: edit the canonical source and re-run the sync script. CI's `protocol-types-sync` job runs each sync script with `--check` and fails on drift.

The traps that bite here are listed in `scripts/diff-checklist.json`, each with a trigger read from the diff, what to check, and where it came from. CI's `checklist` job lists the ones a PR triggers, and itself checks that a document with a `.ja.md` twin did not change alone (observe mode). Run `node scripts/diff-checklist.mjs --base main --worktree` before a commit. When a new trap bites, add an item; prune one that no longer does.

## Monorepo Structure

Each package lives under `packages/` and is built and tested on its own. There is no root-level `package.json` or workspace orchestration (the root `package-lock.json` is an empty stub) — run commands inside a package directory. All published packages (`@wcstack/*` and `wcstack`) share one version and are released in lockstep: `release.yml` bumps every package to the same version whether or not it changed. Its `version_type` is `patch` / `minor`, or `release` (X.Y.Z-rc.N → X.Y.Z) — npm `latest`, from main only; a new major reaches `latest` only through `release`, so `major` is always refused — or `premajor-rc` (X.Y.Z → X+1.0.0-rc.1) / `prerelease-rc` (rc.N → rc.N+1) — npm `next`, a GitHub prerelease, internal `@wcstack/*` deps pinned to the exact rc, run only from `research/state-engine` or a `release/*` branch and pushed back to it. `scripts/compute-next-version.mjs` computes the version, the tag the release notes start from (the last stable tag for a stable release, never an rc) and refuses every other run before the build (`node --test scripts/compute-next-version.test.mjs`): the 4.0 engine (`behaviorOptions` in `packages/state/dist/wcs-manifest.json`) under a major below 4 or the 3.x engine under 4+, a stable release off main, a prerelease elsewhere, a bump that does not fit the current version, a `prerelease-rc` once `v<X.Y.Z>` is tagged, a target already tagged. **The branch is frozen while a release runs**: the run stops before publishing if the branch moved after the dispatch, and a push to it during the publish fails the release's own push. One release runs at a time (`concurrency`). A target npm already has but no tag records — a partial release, where a run published and stopped before its push — is refused; recovering needs a human (the bump commit existed only on the runner, and npm versions cannot be republished). The CHANGELOG keeps the next major's draft under `[Unreleased]` for the whole rc series; only the final release renames it `[X.Y.Z] — date`. `packages/vscode-wcs` is versioned separately.

**Core / framework packages:**
- **`@wcstack/state`** (`<wcs-state>`; `<wcs-ssr>` carries SSR hydration data) — Reactive state management with declarative data binding via `data-wcs` attributes. Reactive proxy, computed properties, list rendering with diffing, conditional rendering, wildcard paths, filter pipeline.
- **`@wcstack/router`** (`<wcs-router>`, `<wcs-route>`, `<wcs-outlet>`, `<wcs-layout>`, `<wcs-layout-outlet>`, `<wcs-link>`, `<wcs-head>`, `<wcs-guard-handler>`) — Declarative SPA routing on the Navigation API (popstate fallback). Typed path params (`:id(int)`, `:slug(slug)`), nested layouts, head management (`<wcs-head>`), route guards, basename support.
- **`@wcstack/autoloader`** (`<wcs-autoloader>`) — Auto-detects and dynamically imports undefined custom elements by scanning the DOM and Import Map entries with `@components/` prefixes; its `dcc` loader brings in a `@wcstack/state` Declarative Custom Component kept in an `.html` file. Uses MutationObserver for dynamically-added elements.
- **`@wcstack/signals`** — Signals-based lightweight reactive core (an alternative to `state`, not a replacement) with async-IO resource adapters and a `wc-bindable` → signal bridge.
- **`@wcstack/view-transition`** (`<wcs-view-transition>`) — View Transition arbiter. A policy tag (renders nothing, binds no data) that makes `router` route swaps and `state` list/branch updates animate; it owns exclusion (`latest` / `queue` / `exhaust`) and the `view-transition-name` policy. `state`/`router` never import it — they find it through the transition-runner protocol on a global symbol. See [docs/view-transition-design.md](docs/view-transition-design.md).

**I/O node components** — declarative wrappers over a Web platform API, exposed via the `wc-bindable-protocol` so they interoperate with `state`/`signals`:
- **`@wcstack/fetch`** (`<wcs-fetch>`, `<wcs-fetch-header>`, `<wcs-fetch-body>`, `<wcs-fetch-defaults>`, `<wcs-infinite-scroll>`) — Async data fetching
- **`@wcstack/storage`** (`<wcs-storage>`) — localStorage / sessionStorage binding
- **`@wcstack/cookie`** (`<wcs-cookie>`) — One cookie's value, read from `document.cookie`; the Cookie Store API (secure contexts) says when to read again
- **`@wcstack/upload`** (`<wcs-upload>`) — File upload with progress
- **`@wcstack/websocket`** (`<wcs-ws>`) — Real-time WebSocket comms
- **`@wcstack/sse`** (`<wcs-sse>`) — Server-Sent Events (EventSource, one-way streaming)
- **`@wcstack/broadcast`** (`<wcs-broadcast>`) — Cross-tab messaging (BroadcastChannel)
- **`@wcstack/worker`** (`<wcs-worker>`) — Dedicated Web Worker primitive
- **`@wcstack/timer`** (`<wcs-timer>`) — Interval / timeout primitive
- **`@wcstack/raf`** (`<wcs-raf>`) — requestAnimationFrame frame-source primitive (first-class `dt`, `suspended` two-phase output)
- **`@wcstack/debounce`** (`<wcs-debounce>`, `<wcs-throttle>`) — Signal coalescing
- **`@wcstack/clipboard`** (`<wcs-clipboard>`) — Clipboard read / write
- **`@wcstack/geolocation`** (`<wcs-geo>`) — Geolocation API
- **`@wcstack/permission`** (`<wcs-permission>`) — Permissions API monitor
- **`@wcstack/notification`** (`<wcs-notify>`) — Desktop notifications (Service Worker support)
- **`@wcstack/midi`** (`<wcs-midi>`) — Web MIDI input/output (one tag for both directions; message decoding with velocity-0 note-off normalization)
- **`@wcstack/audio`** (`<wcs-audio>` + 10 node tags) — Web Audio graphs written as markup. Nesting is the signal chain, `out=`/`param=` route by id, `<wcs-voice poly="N">` gives polyphony. The patch is a **descriptor** (`Patch` plain object) that `AudioGraphCore` consumes; `AudioNode` handles never cross the protocol boundary. See [ADR-14](docs/architecture-hardening/14-handle-graph-wiring.md)
- **`@wcstack/intersection`** (`<wcs-intersect>`) — IntersectionObserver visibility
- **`@wcstack/resize`** (`<wcs-resize>`) — ResizeObserver element-size
- **`@wcstack/scroll`** (`<wcs-scroll>`) — Scroll position of an element or the page: `left` / `top` out, `moveTo` / `moveBy` commands (`moveBy` carries what is under a pixel)
- **`@wcstack/pointer-drag`** (`<wcs-pointer-drag>`) — Pointer drags in an element: `start` / `move` / `end` / `cancelled` carry copies (the handle's `dataset`, distances), never an element. Not the HTML Drag and Drop API
- **`@wcstack/wakelock`** (`<wcs-wakelock>`) — Screen Wake Lock
- **`@wcstack/camera`** (`<wcs-camera>`, `<wcs-recorder>`) — Camera capture + media recording (binds live `MediaStream` handles directly to elements, never through serializable state)
- **`@wcstack/speech`** (`<wcs-speak>`, `<wcs-listen>`) — SpeechSynthesis (TTS) + SpeechRecognition (STT)
- **`@wcstack/defined`** (`<wcs-defined>`) — Custom-element readiness gate (`customElements.whenDefined` with timeout-based load-failure detection)
- **`@wcstack/fullscreen`** (`<wcs-fullscreen>`) — Fullscreen API
- **`@wcstack/picture-in-picture`** (`<wcs-pip>`) — Picture-in-Picture for video
- **`@wcstack/pointer-lock`** (`<wcs-pointer-lock>`) — Pointer Lock API
- **`@wcstack/screen-orientation`** (`<wcs-screen-orientation>`) — Screen Orientation monitor / lock
- **`@wcstack/idle`** (`<wcs-idle>`) — Idle Detection API
- **`@wcstack/network`** (`<wcs-network>`) — Network Information monitor
- **`@wcstack/media-query`** (`<wcs-media-query>`) — `matchMedia` monitor (`query` attribute → `matched` / `media` / `supported`; the output is `matched`, not `matches`, because `Element.prototype.matches()` exists)
- **`@wcstack/share`** (`<wcs-share>`) — Web Share API
- **`@wcstack/contacts`** (`<wcs-contacts>`) — Contact Picker API
- **`@wcstack/credential`** (`<wcs-credential>`) — Credential Management API
- **`@wcstack/eyedropper`** (`<wcs-eyedropper>`) — EyeDropper color picker
- **`@wcstack/tilt`** (`<wcs-tilt>`) — Device Orientation (tilt) events
- **`@wcstack/accelerometer`** (`<wcs-accelerometer>`) — Accelerometer sensor
- **`@wcstack/gyroscope`** (`<wcs-gyroscope>`) — Gyroscope sensor
- **`@wcstack/magnetometer`** (`<wcs-magnetometer>`) — Magnetometer sensor
- **`@wcstack/ambient-light-sensor`** (`<wcs-ambient-light-sensor>`) — Ambient Light sensor

**Other packages:**
- **`wcstack`** (unscoped entry package, `packages/wcstack`) — The npm entry point and the SPA-core bundle: `wcstack/auto` ships `dist/auto.min.js` bundling state + router + fetch + storage + autoloader by inlining the members' published `/auto` entries with Rollup (`exports` has only `./auto` — deliberately no `index.esm.js`). It must build after all members; release.yml appends it last to the build order. Its README doubles as the AI authoring guide, read from the package or from jsDelivr (`https://cdn.jsdelivr.net/npm/wcstack/README.md`): npm's registry does not serve the wcstack READMEs, so `npm view wcstack readme` prints nothing. See docs/distribution-robustness-impl-plan.md.
- **`@wcstack/server`** — Server-side rendering for wcstack components (`renderToString()` on [`@wcstack/happy-dom`](https://github.com/wcstack/happy-dom), a fork of happy-dom made faster for it, kept in its own repository with versions of its own: the dependency is an exact version, and a release leaves it as it is). Loaded by the first render, not by the import: `@wcstack/testing` uses the server's helpers on the user's `happy-dom`.
- **`@wcstack/devtools`** (`<wcs-devtools>`) — In-page DevTools overlay (state trees, wiring, update timeline). It reaches the runtimes only through the DevTools Hook Protocol (`globalThis.__WCSTACK_DEVTOOLS_HOOK__`, [docs/devtools-hook-protocol.md](docs/devtools-hook-protocol.md)) and never imports `@wcstack/state`.
- **`@wcstack/lint`** (bin `wcs-validate`) — Static-contract validator CLI. No source of its own: `npm run build` builds `packages/vscode-wcs` and copies its `dist/cli.cjs` (`scripts/build.mjs`).
- **`@wcstack/typescript`** (bins `wcs-schema`, `wcs-tsc`) — `wcs-schema` derives the manifest `stateSchema` from a typed state file; `wcs-tsc` type-checks `<wcs-state>` inline scripts in HTML (as JavaScript, as the browser runs them); `@wcstack/typescript/vite` (`wcstack()`) makes `vite build` emit every `<wcs-state src>` file. Its build also builds `packages/vscode-wcs` and copies `schema-core.cjs` / `tsc-core.cjs` (`scripts/build-schema-core.mjs`).
- **`@wcstack/testing`** — Headless test helpers (`mount()` / `settle()` / `fire()` / `installDom()`) for Vitest + happy-dom. Its build first rebuilds `packages/state`, `router` and `server` from source (`scripts/build-deps.mjs`), rewriting their committed dist.
- **`@wcstack/mcp`** (bin `wcs-mcp`; `private`, research on `research/mcp`) — MCP server that runs a `<wcs-state>` page headlessly for an AI agent: `page_open` / `page_go` / `page_wait`, `state_describe` / `state_read` / `state_write` / `state_call`, `dom_snapshot` / `dom_fire`, `network_respond` / `network_send`, and the `wcs-state://root` resource, over stdio under both MCP revisions (2025-11-25, 2026-07-28). The page runs in the window of `@wcstack/testing`'s `installDom()`, with the real `router` / `fetch` / `storage` / `debounce` / `timer` / `sse` / `websocket` elements; there is no network — a request is held until the agent answers it, or answered with a file under the root (`src/network.ts`), and an `EventSource` or a `WebSocket` until the agent opens it and sends over it (`src/streams.ts`, compared with recordings too: `__tests__/fixtures/streams/`). Each page runs in a worker thread of its own (`src/threads.ts` in the server, `src/page-thread.ts` in the thread, `src/host.ts` the page), so nothing of a page but what it stored reaches the next. `src/scripts.ts` reads the page and runs its scripts in a browser's order (the elements are defined where the page loads their packages, after the body's scripts: `src/upgrade.ts`), `src/window.ts` supplies what a browser's window has and Node lacks (dialogs, links and forms, the loading events), `src/globals.ts` makes one of the window and `globalThis`, `src/navigation.ts` has the page's history and the Navigation API, `src/clock.ts` the page's timers and `Date`, which `page_wait` puts forward — what the host waits for itself goes by `node:timers` and `realNow()` (what these do is compared with recordings of real browsers: `__tests__/fixtures/{navigation,scripts,clock}/record.mjs`), `src/modules.ts` resolves the page's modules as a browser does. The state is reached through `<wcs-state>`'s public API (`createState`, `$resolve`) and its changes heard through the DevTools Hook Protocol — `@wcstack/state` is not changed and none of its internals is imported. It depends on the registry versions of `@wcstack/state` / `server` / `testing` / `router` / `fetch` / `storage` / `debounce` / `timer` / `sse` / `websocket` (as `server` does on `state`), on `happy-dom` and on `@modelcontextprotocol/server`. `release.yml` skips it while it is `private`, the README banner sync too, and its `dist` is not committed (`packages/mcp/.gitignore`).
- **`packages/vscode-wcs`** (`wcstack-intellisense`) — VSCode extension providing TypeScript language features for `<wcs-state>` inline scripts in HTML, and the canonical validator core behind `wcs-validate`. Versioned independently from the published npm packages.

## Build & Development Commands

All commands run from within a specific package directory (e.g., `packages/state/`):

```bash
npm run build            # Clean dist, compile TypeScript, bundle with Rollup
npm run clean            # Remove dist/ (where defined)
npm test                 # Run tests once (vitest run)
npm run test:watch       # Run tests in watch mode
npm run test:coverage    # Run tests with coverage (enforces thresholds)
npm run lint             # oxlint on src/
```

Exceptions:
- `packages/lint`: `test` / `test:coverage` run `scripts/smoke-test.mjs`, `lint` is `node --check` on its two scripts, no `test:watch`.
- `packages/vscode-wcs`: no `clean` or `lint`; `build` is `node esbuild.config.js`.
- `packages/server` adds `test:e2e` (`vitest.e2e.config.ts`).
- `packages/state`: see [The 4.0 engine](#the-40-engine-packagesstate) (adds `typecheck` and `golden`).

To run a single test file:
```bash
npx vitest run __tests__/someFile.test.ts
```

## Build Pipeline

Each package follows the same build flow: `rimraf dist .tsc-out` → `tsrs --noEmit` → `rollup -c`, with these exceptions:
- `typescript` appends `scripts/build-schema-core.mjs`; `testing` prepends `scripts/build-deps.mjs` (see Other packages).
- `lint` is `scripts/build.mjs` and `vscode-wcs` is `node esbuild.config.js` — neither runs tsrs / Rollup.
- `state` is `node build.mjs` (esbuild + terser; tsc never emits and Rollup only bundles the `.d.ts`; it also writes `dist/wcs-manifest.json`) — see [The 4.0 engine](#the-40-engine-packagesstate).

Rollup produces two outputs from `src/exports.ts`:
- `dist/index.esm.js` — ESM bundle, and what `exports["."]` resolves to (minified in `@wcstack/state` — requirement N1)
- `dist/index.d.ts` — Bundled type declarations (via rollup-plugin-dts)

`@wcstack/state` also emits `dist/split/**` (the `/core` and `/features/*` entries), `dist/define.js`, `dist/parser.esm.js` and `dist/manifest.esm.js`.

Most packages add a third entry from `src/auto.ts` — `dist/auto.min.js`, exposed as `exports["./auto"]`. It lets a page activate the component with a single `<script>` tag (no manual registration), and is **bundled self-contained with no static imports**, so one `integrity` attribute covers the whole runtime. `src/auto.ts` must import only from `./exports`; a relative import of a sibling dist file would silently destroy that property. See [docs/sri.md](docs/sri.md).

There is deliberately no `dist/index.esm.min.js`: it appeared in no `exports` map, and its only consumer was the old auto stub. A minified named-export bundle is still built only where there is no self-contained auto bundle: `@wcstack/signals` (no `src/auto.ts` by design) and `@wcstack/server`. Neither appears in an `exports` map.

Two gates guard `@wcstack/state`; CI's `state` job runs both after the build, and each takes `--check` (the default) or `--update`:
- `scripts/check-state-size.mjs` reads `packages/state/dist` only. The gzip (level 9, each file on its own) of `index.esm.js`, `auto.min.js`, `split/core.js` with its chunks, each `split/features/*.js` beyond the core and `split/auto.js` beyond the core may not exceed `scripts/state-size-baseline.json` by more than 3 %, plus an entry's optional `slack` in bytes (kept across `--update`; none is set). Two absolute limits live in the script, not the baseline: **`dist/core.min.js` ≤ 20,480 B (20 KiB)** (the 4.0 core target; 20,000 B until 2026-10-07) and `dist/define.js` ≤ 1,024 B (`/define`, the helper entry, has no runtime). The 3.x probe, a `defineState`-only import of `.`, is gone: in 4.0 it keeps about 21 KB. The baselines are re-recorded from the release's dist as part of each release (last: 5.0.0, 2026-12-27); what each 5.0 change did to them is recorded in `docs/v5-direction-2026-11.md` §4.3 (ja), and the 4.x releases' in `docs/state-engine-rewrite/v4-remaining.ja.md`. `core.min.js` is 20,477 B — **3 B under its absolute limit**: the next core addition first cuts something; a core change still has to justify its bytes. The split core is 24,826 B (limit 25,571 B), `index.esm.js` 66,247 B (68,234 B) and `auto.min.js` 62,846 B (64,731 B). The add-ons run from `delegation` at 488 B and `release` at 531 B to `scopes` at 9,662 B and `diagnostics` at 17,544 B, and `split/auto.js` is 661 B.
- `scripts/check-state-coupling.mjs` bundles `src` with esbuild in memory and needs `packages/state`'s `node_modules`. It checks that each add-on's outputs beyond the core chunk carry only that add-on's modules, that `split/auto.js` carries no add-on code, that the core entries (`core.ts`, `core-entry.ts`, `split-auto.ts`) reach no add-on, and that `public/defineState.ts` imports nothing. It also holds three lists in `scripts/state-coupling-baseline.json`: the core → add-on imports (only the full and tooling entries), the core modules each add-on imports, and the modules that run code when evaluated (`auto.ts`, `split-auto.ts`, `core-entry.ts`, and `public/parser.ts`, which turns its renderer on). The add-on modules are `src/{temporal,scopes,recursion,ssr,devtools,diagnostics}/`, `src/native/` (the `native-commands` add-on), `src/filters/formats.ts` and `src/features/*`; the add-on list is read from `build.mjs`'s `FEATURES`.

Re-record both baselines with `--update` as part of each release. The size gate refuses to record past an absolute limit; the coupling gate refuses while a rule without a baseline fails. Between releases, treat a failure as a real signal rather than a stale baseline.

A change can edit the gates that judge it, so such an edit is made visible, not forbidden (docs/verification-practices-study.md §2.1). `.claude/settings.json` asks before an agent edits a gate input — the two baselines and scripts, the `vitest.config.ts` thresholds, `e2e/playwright.config.ts`, the workflows, the settings file itself — or runs a gate with `--update`. CI's `gate-changes` job (`scripts/gate-changes.mjs`, also `--worktree` before a commit) lists them, and the coverage exclusions a PR adds. The `state` job also judges the build by the base's size gate. Both are observe mode: they never fail. Name the decision behind such a change in the PR.

Every published package's `dist` is committed (`packages/vscode-wcs`'s is not), but only rebuilt at release, so between releases it lags `src`. `packages/vscode-wcs` reads `@wcstack/state` through a `file:../state` symlink, i.e. the *committed* `packages/state/dist` (the 4.0 engine since the R1 swap; see [vscode-wcs and the tooling](#vscode-wcs-and-the-tooling-read-the-40-engine)). A parser or manifest change does not reach the extension, the `wcs-validate` CLI, `@wcstack/typescript`'s `schema-core.cjs` / `tsc-core.cjs`, or the vsix until `npm run build` is run in `packages/state` — meanwhile the extension runs the parser of the last engine build (missing `wcs/binding-syntax` diagnostics; `wiringLens` hover / definition / references / inlay hints and `bindingSyntaxValidator` silent on the affected forms). **Build the engine package before packaging the extension (`npm run package`), and re-run the vscode-wcs tests afterwards**, since newly-appearing diagnostics can change existing expectations. CI's `wcs-validate` job builds the engine from source first.

Two more traps around committed dists: `npm run build` in `packages/testing` rebuilds `state`, `router` and `server` in place and dirties their committed dist (restore with `git checkout -- packages/<pkg>/dist` when that was not the intent); and `packages/vscode-wcs/src/service/generated/builtinTags.generated.ts` + `packages/vscode-wcs/wcs.html-data.json` are generated from the committed dists by `packages/vscode-wcs/scripts/emit-builtin-tags.mjs` (release.yml regenerates them; CI runs `--check`) — never edit them by hand. `domProperties.generated.ts` beside them (the native elements' properties) comes from TypeScript's `lib.dom.d.ts` by `scripts/emit-dom-properties.mjs`; a unit test compares the two.

## The `@wcstack/state` 4.0 engine

4.0 rewrote `@wcstack/state`. The plan and the record of the work are in `docs/state-engine-rewrite/` (start with [v4-remaining.ja.md](docs/state-engine-rewrite/v4-remaining.ja.md)); [docs/migration-v4.md](docs/migration-v4.md) / `.ja.md` is the 3.x → 4.0 guide.

### The 4.0 engine (`packages/state`)

- **Build**: `npm run build` runs `build.mjs`. esbuild bundles each entry with the internal property names listed in `mangle.mjs` shortened (`mangleProps`), then `minify.mjs` runs terser over the runtime bundles and every split file; rollup-plugin-dts emits only the `.d.ts`. tsc never emits (`tsconfig.json`: `noEmit: true`, `rootDir: "."`, no `outDir`). There is no `WCS_STATE_UNMINIFIED`: the runtime bundles are always minified. `dist/` is committed, like every published package's (the build is deterministic). But `src/version.ts` imports `package.json`, and esbuild hashes that input into the name of the chunk holding `VERSION`: any edit to `packages/state/package.json` (the `files` list included) renames that chunk, so a fresh build then differs from the committed dist in the chunk name and in terser's identifiers, with the same behaviour. The release rebuild (which bumps the version anyway) absorbs it; do not commit such a rebuild between releases.
- **Outputs**: the same `exports` layout as 3.x — `dist/index.esm.js`, `dist/auto.min.js`, `dist/split/{core,features/*,chunks/*}.js`, `dist/define.js`, `dist/manifest.esm.js` + `dist/wcs-manifest.json`, `dist/parser.esm.js` and the `.d.ts` files (`__tests__/public-surface.test.ts` compares the surface with 3.5.4's, frozen in `__tests__/fixtures/state-3.5.4`) — plus two files no `exports` entry names: `dist/split/auto.js` (the split build from one `<script type="module">`, loading add-ons from `./features/` beside it) and `dist/core.min.js` (the core alone). `index.esm.js`, `auto.min.js` and every file of `dist/split` carry a source map beside them (`<file>.map`, TypeScript sources embedded, about 2.2 MB of the 2.8 MB published; esbuild's map chained through terser in `minify.mjs`); `core.min.js` and the tooling entries have none. The split files are one esbuild build, so core and add-ons share the shortened names and must come from the same build; the tooling entries (`define`, `manifest`, `parser`) are not name-shortened.
- **Core size target: ≤ 20,480 B (20 KiB) gzip of `dist/core.min.js`** (raised from 20,000 B on 2026-10-07). It is 20,477 B at 5.0.0 — **3 B of room** (4.37.1 has 45 B): a fix goes into an add-on unless the author decides otherwise for that change, with its byte count (docs/v4-direction-2026-10.md §4). `scripts/check-state-size.mjs` enforces it as an absolute limit (see the size gates above). Tests do not check it, so run the gate after a core change.
- **`mangle.mjs`**: read its header before adding a name. A name the DOM, a protocol, a config key, a public method, DevTools, an author's object, or a string lookup reaches must not be listed. `__tests__/bundle.test.ts` / `split.test.ts` run the conformance scenarios on the mangled, tersed builds.
- `src/auto.ts` imports `./element`, `./hooks` and `./features/all`, not `./exports`; esbuild bundles it from source, so `dist/auto.min.js` is still self-contained.
- **Commands**: `build`, `clean`, `test`, `test:watch`, `test:coverage` (99.5 / 98.5 / 100 / 99.5, as 3.x), `lint`, `typecheck` (`tsrs --noEmit`), `golden` (re-records `__tests__/golden/current-3.3.0.json` from the 3.x dist `WCS_GOLDEN_DIST` names; it refuses a 4.0 dist, so the golden is frozen). No `__tests__/setup.ts`. Benchmarks: `npx vitest run --config bench/vitest.perf.config.ts`, `bench/run-all.sh` (`CURRENT_BUNDLE` names the 3.x bundle to compare with). Scale verification (locality / linearity / boundedness / limits / correctness at scale, [scale-verification.ja.md](docs/state-engine-rewrite/scale-verification.ja.md)): `npx vitest run --config bench/vitest.scale.config.ts` (happy-dom, src, work counted), `node bench/scale/browser.mjs` (Chromium, dist, after a build), `node bench/scale/report.mjs <out dir>`.
- **Cross-package tests**: the 3.x side of the parity tests is frozen — `public-surface.test.ts` reads `__tests__/fixtures/state-3.5.4`, the JSON goldens in `__tests__/golden/` do not change, and `scripts/ssr-3x.mjs` refuses a 4.0 dist (`WCS_3X_PACKAGES` names 3.x packages to render with). `regression-3x-binder-router.test.ts` reads the committed `packages/router/dist`. `packages/router/__tests__/routeRange.state.test.ts` imports `../../state/src`, so a state change can break the router suite.
- **5.0 changed defaults** (it did not rewrite the engine): the ones the mistake catalogue shows authors fall into. `docs/migration-v5.md` / `.ja.md` lists each with what a 4.x page writes to do the same on both, and `docs/v5-direction-2026-11.md` (ja) holds the author's decisions (§8) and what each change measured (§4.3). 4.34's `v5-migration` add-on, which announced them, is removed: 5.0 does what it announced. Two add-ons are new, `delegation` (`on…#delegate:`) and `script-guard` (`javascript:` URLs, `attr.on*:`), and the example apps' specs read the console (run the e2e over a build).
- **What fails alone, and what fails the page** (5.0): a binding found wrong once a custom element's class is there — an undeclared member (`#38`), an `#init=` its shape does not allow, a handle bound to a path, `command.` / `eventToken.` / a spread the declaration does not cover — fails that binding alone, whenever the class arrives. What the markup alone decides (syntax, an unknown modifier or filter) and a native element's refusal at page level still fail the initialization.
- **Version**: 5.0.0 is on npm `latest` (2026-12-27, from main with `release`, after 5.0.0-rc.1 – rc.5 from `release/5.0`; `next` was moved to 5.0.0 by hand). What each release changed is in `CHANGELOG.md`, what a page does on upgrading in `docs/upgrading-4x.md` and `docs/migration-v5.md`, the record of the 5.0 work and of each rc in `docs/v5-direction-2026-11.md` (ja), the record of each 4.x release (the run, the verification, the follow-ups) in `docs/state-engine-rewrite/v4-remaining.ja.md`, and the seam apps behind the minors with the author's decisions in `docs/seam-apps.md` and `docs/v4-direction-2026-10.md` §5. 4.0.0 was released from main with `release` after the rc series (4.0.0-rc.1 – rc.9 on `next`); 3.x ended at 3.5.4; 4.11.1 reached npm for two packages only and was skipped (#591). The engine compares `<wcs-ssr version>` with its own by major.minor, so it reads any 5.0.x SSR output as its own (an rc's too) and discards another minor's snapshot, 4.x and 3.x included (`__tests__/ssr-3x.test.ts` pins `VERSION` to 4.0.0).
- **Layout**: `engine.ts` (the reactive core; path patterns in `pattern.ts`, lists and rows in `list.ts`, the dirty strategy in `strategy/`), `element.ts` (`<wcs-state>`), `dom/` (binding plans, views, binder, mounts, wc-bindable), `parser/` (the `data-wcs` grammar, a port of 3.x `bindTextParser/`), `filters/`, `token.ts`, `hooks.ts` (the slots the add-ons fill), and one directory per add-on (`temporal/`, `scopes/`, `recursion/`, `ssr/`, `devtools/`, `diagnostics/`, `native/` for `native-commands`) with its entry under `features/`.
- **Differences from 3.x that touch the protocols**:
  - binder — 4.0 renders top-level `for:` / `if:` of inserted content only when the caller passes `bind(subtree, { range: true })` ([docs/binder-protocol-design.md](docs/binder-protocol-design.md), migration-v4 §3.9); 3.x ignores the second argument.
  - command-token — 4.0 calls `target[method](...args)` (`dom/wc.ts`) instead of `Token.emit` → `Reflect.apply`, and does not call a detached element; arguments are still passed verbatim and not awaited. 5.0: the completion reaches the caller (the wc-bindable applier profile's A3) — `emit()` returns what each subscriber returned, and the place of one that throws holds a promise rejected with what it threw (still reported by the token's name, and marked as handled; 4.x left `undefined` there); an emit first applies what the update has queued for the element it calls, so a command sees the inputs written before it; and `on…: $command.x` emits with no arguments (4.x passed the event and the row's indexes). With the `native-commands` add-on (in the full entries) a native element's `command.<method>:` calls a method from a fixed table (`src/native/commands.ts`, published as the manifest's `nativeCommands`), with no arguments when the first one is an `Event`; 3.x (and `/core` without the add-on) refuse native elements.
  - wc-bindable `inputs[].attribute` — 4.0 writes an input to its property only and never writes the attribute (3.x mirrored it as `String(value)`). The protocol defines the hint as a declaration for tooling; reflecting is the element's job in its setter, and every wcstack I/O node does it in its own encoding (presence for booleans, `"on"` / `"off"` for `<wcs-audio>`'s `limiter`). Decision 2026-10-08, superseding rc.7's boolean encoding; wc-bindable 0.10.0 adopted it as the applier profile's A1 (docs/spec-proposal-input-attribute-reflection.md).
  - `undefined` — 5.0 writes `undefined` after a value to a custom element's input (the applier profile's A2; `dom/view.ts`): a parent replaced by an object without the key, or a getter that starts returning `undefined`, reaches the element. 4.x never wrote it (B8, decision 2026-10-10, docs/spec-proposal-undefined-write-skip.md §8). With A1 (4.0), A2 and A3 (above), state claims the wc-bindable applier profile. An element with no value (`undefined`) still does not replace a seed at an element-authority first sync. The I/O nodes handle `undefined` (React 19 and direct assignments deliver it): it restores the attribute the element started with, `null` clears it, and neither is written as a string (`protocol/input-attribute.ts`).
  - `@state` — still a parse error (`parser/parseStatePart.ts`, message 32), but the migration-hint prose lives only in the diagnostics add-on (`diagnostics/messages.ts`): a `/core` page without `features/diagnostics` prints only the message number and the offending text.
- **CI**: a PR touching `packages/state/` gets the `state` `ci` matrix job (lint → build → the size and coupling gates → typecheck → test:coverage; a PR that touches only those gates or their baselines in `scripts/` selects it too), and `wcs-validate` builds it on every PR.

### vscode-wcs and the tooling read the 4.0 engine

- `packages/vscode-wcs` depends on `"@wcstack/state": "file:../state"`, the 4.0 engine. `@wcstack/lint`, `@wcstack/typescript` and the vsix bundle it, so they carry the 4.0 rules, and every page in the repository must pass them.
- **CI**: the `wcs-validate` job builds `packages/state` from source before vscode-wcs, lint and typescript. `ci.yml` and `e2e.yml` run only on pull requests to `main` and `release/**`, so a commit pushed without one (`research/*`, or a release branch directly) gets none of these gates — run them locally there: `node scripts/verify.mjs --base main --worktree` (lint and tests of the packages CI would select; `--heavy` adds build, the state gates, typecheck and coverage, and puts back a dist it rebuilt), or the `verify` skill (`.claude/skills/verify/`). `detect-changes` calls the same script, so the selection cannot drift. Put the `Verified:` line it prints in the commit message.
- **Release** (decision R8; the rules are in the release paragraph under Monorepo Structure): the rcs were cut from `research/state-engine` with `premajor-rc` / `prerelease-rc` (npm `next`), and 4.0.0 with `release` on main after the branch was merged (`major` is refused). (4.0.0-rc.1 went out partial on 2026-10-04: 31 of the 49 packages reached npm before router's prepublishOnly failed, with no tag or bump commit; the branch was then set to 4.0.0-rc.1 by hand and the series continued at rc.2. Since then the release runs the package tests after the bump, at the target version.) A stable release runs from main only, and main is the 4.0 engine, so `release.yml` cannot ship a 3.x patch any more. npm `next` keeps pointing at the last rc unless it is moved by hand (`npm dist-tag add <pkg>@<version> next`, which asks for the second factor in the browser once per package; the workflow's OIDC credential only publishes). `release.yml` still skips `private: true` packages. The extension is published by hand (no workflow does it): 3.0.0 carries the 5.0 rules (on the Marketplace since 2026-12-27); 4.x projects stay on 2.27.x, 3.x ones on 1.21.x.

## Testing

- **Framework:** Vitest with happy-dom environment, except `server` / `vscode-wcs` / `mcp` (Vitest default, Node — `mcp`'s host installs its own happy-dom window) and `typescript` (`node`); `lint` has no Vitest, only a smoke test
- **Test location:** `__tests__/` directory in each package, pattern `__tests__/**/*.{test,spec}.{js,ts}` (`vscode-wcs`: `__tests__/**/*.test.ts`)
- **Setup file:** `__tests__/setup.ts` per package, except `mcp`, `server`, `state`, `testing`, `typescript`, `vscode-wcs`
- **Coverage thresholds** (statements / branches / functions / lines, in each package's `vitest.config.ts`): 100/100/100/100 in 23 packages, 100/97/100/100 in 24, `state` 99.5/98.5/100/99.5, `mcp`, `testing` and `typescript` 95/90/95/95, none in `server` and `vscode-wcs`. Treat 100/97/100/100 as the baseline for a new package
- Test descriptions are written in Japanese
- Real-browser coverage lives in `e2e/` (Playwright, over the local `packages/*/dist`). A run starts its own static server (port 4173) and never uses one that is already listening — it could be another working tree's, serving that tree's files: with the port taken it stops before any test, so give a second run its own port, 4174–4197 (`PORT=4180 node scripts/verify.mjs --e2e`; from 4199 up are the ports of the specs' own servers), and leave `reuseExistingServer` off. CI retries a failed test twice for diagnosis only: a test that passes on a retry fails the run (`failOnFlakyTests`), and the job summary names it with its first failure — find its cause and fix it, or delete the test and write down why
- Bounded exhaustive suites replay the real code over every sequence of operations up to a depth and check named laws after each step, with the shortest counterexample per law ([docs/formal-methods-study.md](docs/formal-methods-study.md)): `packages/fetch/__tests__/operationLane.exhaustive.test.ts` (`LANE_DEPTH`, 5 in CI), `packages/router/__tests__/navigation.exhaustive.test.ts` (`NAV_DEPTH`, 4 in CI; 6 locally takes about 6 minutes), and the `*Core.exhaustive.test.ts` of `fetch`, `websocket`, `wakelock`, `upload`, `credential`, `contacts`, `share`, `eyedropper`, `worker`, `sse`, `camera`, `speech`, `fullscreen`, `pointer-lock`, `picture-in-picture`, `screen-orientation`, `geolocation`, `clipboard`, `notification`, `midi`, `idle`, `permission`, `timer`, `debounce`, `raf`, `defined`, `audio`, `storage`, `cookie`, `scroll`, `pointer-drag`, `broadcast`, `intersection`, `media-query`, `accelerometer`, `gyroscope`, `tilt`, `magnetometer` and `ambient-light-sensor` (`CORE_CALLS`; explorer in `test-support/io-patterns/`), which run until no new state is left and call a command inside every event (an event is synchronous: its listener may issue the next command there). A broken variant goes on the test side, never as a switch in `src/`. `e2e/tests/arrival-order.spec.ts` does the same across packages, in real browsers: it holds what a small page asks for (the packages' scripts, the state's file, a volume, a part's definition, the first response) and delivers it in every order the page allows, under every order of the script tags — 12 pages, 126 orders. The counterexamples of its trap pages are pinned (`KNOWN`); `ARRIVAL_PACKAGES=<dir>` runs it over another build's dists
- `.github/workflows/e2e.yml` also runs once a week on main with the latest Playwright, whose browsers are ahead of the pinned ones; a failure opens an issue (docs/verification-practices-study.md §4.8)
- `.github/workflows/deep.yml` runs the exhaustive suites that have a depth setting deeper than CI, and the property tests for ten minutes each with new inputs, once a week on main (`workflow_dispatch` runs it on a branch); a failure opens an issue. A depth the explorer's memory does not allow is named there
- `.github/workflows/mutation.yml` breaks the lines a PR to main changes, one small change at a time (mizchi/mutator, on Node 24 and Vitest 5 for that job only), and lists the changes no test noticed on the diff and in the job summary. Observe mode: a finding never fails the PR ([docs/verification-practices-study.md](docs/verification-practices-study.md) §4.7)
- Property tests (fast-check, shrinking to the shortest failing input) cover what is too wide to enumerate: `packages/signals/__tests__/reactive.property.test.ts` (against a naive reference) and `packages/state/__tests__/property.equivalence.test.ts` — after random writes (list operations, `$update`, two writes in one drain), the page's DOM equals the same final data drawn by a new `<wcs-state>` (docs/verification-practices-study.md §2.5)

## Linting

oxlint, with one configuration for every package: `.oxlintrc.json` at the root (oxlint finds it from the package directory). A change to it selects every package in CI. Notable rules:
- `no-explicit-any` and `no-this-alias` are off
- Unused vars prefixed with `_` are allowed
- Test files have relaxed rules

## TypeScript Configuration

Two compilers check the code. `tsrs` (the Rust port of TypeScript 7) is the type-check gate, in `build` and `typecheck`; `typescript` 5.9 stays for what needs its JavaScript API: `@rollup/plugin-typescript`, `rollup-plugin-dts`, `@wcstack/typescript` and `packages/vscode-wcs`. The code must pass both. TypeScript 7 includes no `@types/*` by default, so a tsconfig that needs Node's types names them (`"types": ["node"]`).

Root `tsconfig.json` sets ESNext target/module with bundler module resolution, strict mode, and DOM lib types. Each package extends this and sets its own `outDir`/`rootDir` (`state` sets `noEmit: true` and `rootDir: "."` instead).

## Architecture Notes

### Core interop protocols

These protocols are how `state`/`signals` talk to I/O node components, and how custom tags bind to one another. They are the heart of the project — read the per-package `README.md` and `docs/` before changing them.

- **`wc-bindable-protocol`** — A component declares its bindable surface as `static wcBindable = { protocol: "wc-bindable", version, properties, inputs?, commands? }` (canonical types: `/protocol/wc-bindable.ts`). `properties` are observable outputs: each names the `event` the element dispatches on change, an optional `getter` that reads the value from that event, and an optional `semantics` (`"state"` / `"event"` / `"handle"`). `inputs` (the settable surface, with an optional `attribute` hint) and `commands` (invocable methods, with the optional `async` hint and — wc-bindable 0.11 — `requires`, the declared members whose value must be truthy for the command to be carried out; since 5.0 six elements declare it — `<wcs-ws>`, `<wcs-worker>`, `<wcs-notify>`, `<wcs-storage>`, `<wcs-upload>`, `<wcs-broadcast>` — state makes the call whatever it names, and the lint reads it as `wcs/command-not-ready`) are declarative metadata. An input may carry `initial: "target"` (the element holds the member at the first sync — `<wcs-storage>`'s `value`, the elements' `trigger`) and a property `semantics`; both are wcstack's proposals, adopted upstream on 2026-12-05 for the first revision after wc-bindable 1.0.0 (wc-bindable-protocol#67 and #118; a declaration that uses them should then carry `version: 2`) — neither is in 1.0. State honors `initial` for two-way members only, and writes the element's value to its path (its own behavior, not the specification's). This lets `data-wcs` (and signals' `bindNode`) wire DOM elements together without per-element glue. I/O node components implement this so they interoperate with `state`.
- **`command-token` protocol** — `state → element` imperative command invocation: `$commandTokens` / `$command.<name>` / `command.<method>:`. Positional arguments are passed through verbatim (4.0: `target[method](...args)` in `dom/wc.ts`; 3.x: `Token.emit` → `Reflect.apply`); the runtime does not `await` them. 5.0: `emit()`'s result carries each subscriber's completion (a throw as a rejected promise), the element's queued inputs are applied before the call, and `on…: $command.x` emits with no arguments.
- **`event-token` protocol** — the dual of command-token: `element → state` event dispatch. `$eventTokens` / `eventToken.<prop>: <name>` / `$on`. Keys are `wcBindable` property names.
- **`transition-runner` protocol** — how a package that mutates the DOM (`state`'s drain, `router`'s route swap) hands that mutation to whoever arbitrates view transitions. Canonical source `/protocol/transition-runner.ts`, mirrored per package by `scripts/sync-protocol-types.mjs`. No arbiter installed = the mutation runs directly and synchronously, exactly as before the protocol existed. Invariant: a mutation handed to `run()` is applied exactly once, whatever is decided about animating it.
- **`binder` / `ssr-snapshot` protocols** — the same global-symbol pattern: `router` hands DOM it inserted to `state` for binding (`/protocol/binder.ts`, [docs/binder-protocol-design.md](docs/binder-protocol-design.md); version 2 adds an optional `release(subtree)` for an inserter that throws content away for good — htmx, never the router — implemented by `state`'s `release` add-on, §10), and `server` asks `state` to build the hydration snapshots as a final pass (`/protocol/ssr-snapshot.ts`, docs/ssr-router-design.md §5). Both are mirrored by `scripts/sync-protocol-types.mjs`.
- **DevTools Hook Protocol** — `globalThis.__WCSTACK_DEVTOOLS_HOOK__`, through which `@wcstack/devtools` observes the runtimes without importing them ([docs/devtools-hook-protocol.md](docs/devtools-hook-protocol.md)).

### Component package layout (I/O node pattern)

Each I/O node component splits into two layers:
- **Core** (`src/core/XxxCore.ts`) — framework-agnostic logic over the platform API. Holds state, exposes `commands`, emits events. Testable without the DOM custom element. Packages using the shared request lane / capability layer carry generated copies of `io-core/` next to it.
- **Shell** (`src/components/<Name>.ts`) — the actual custom element (`HTMLElement` subclass) that wraps Core, handles attributes/lifecycle, and declares `static wcBindable`. The class is usually `WcsXxx`; a few older packages (fetch, storage, timer, raf, debounce) name it `Xxx` and export it as `WcsXxx` (`export { Fetch as WcsFetch }`). The Shell class is exported so adopters can subclass it.

`src/exports.ts` is the Rollup entry; `src/auto.ts` is the single-tag bootstrap (it calls the package's `bootstrapXxx()`, which registers the tags via `registerComponents.ts`).

### Autoloader Flow
1. Parses the page's Import Map for `@components/` namespace entries
2. Scans the DOM using TreeWalker for undefined custom elements
3. Resolves tag names to module URLs via namespace matching
4. Dynamically imports and registers components
5. Observes DOM via MutationObserver for elements added after initial scan

### Router Architecture
- `src/components/Router.ts` orchestrates navigation, matching routes, and rendering; it also holds the `popstate` fallback
- `src/components/Route.ts` holds a route's parsed path and weight; `matchRoutes.ts` / `testPath.ts` match the URL, `showRoute.ts` / `hideRoute.ts` toggle visibility
- `src/components/Layout.ts` / `LayoutOutlet.ts` handle nested layout templates
- `src/Navigation.ts` only feature-detects the Navigation API (`getNavigation()`)
- Route priority: more segments first, then more static segments (`users` > `:id` > `*`), then definition order — catch-all `*` is lowest (README §3.3)
- A static segment is matched as the characters written, and the URL's segments are percent-decoded after the path is split (`matchRoutes.ts`, `decodeSegment`): params are decoded. A path the app writes is put in `location.pathname`'s form before it is compared (`normalizePathname.ts`, `encodePathname`), and `path` — with a guard's `toPath` / `fromPath` — stays in that form (README §3.6, issue #694)
- Supports basename for sub-directory deployment

### State engine (4.0, `packages/state`)

The layout is in [The 4.0 engine](#the-40-engine-packagesstate).
- Binding syntax: `property[#modifier]: path[|filter[|filter(args)...]]` — v2 removed the `@state` selector (parse error with a migration hint): one state tree per root; graft subtrees with `<wcs-state mount="path">` volumes and read them as `path.…`

## Examples

- Root `examples/` holds cross-package demo apps only (e.g. `state-camera-record-upload`, `state-notification-chat`, `state-cross-tab-todo`, `ssr`) plus `websocket-chat/` — one chat scenario implemented in five stacks (vanilla / state / signals / React / Vue) on one shared WebSocket server. See `examples/README.md` for the full list and ports.
- **Seam apps** (`router-auth`, `router-admin`, `state-collab-board`, `signals-shop`) are the larger apps written to find defects ([docs/seam-apps.md](docs/seam-apps.md)): a first-time author built each from the public documents only, and each has an e2e spec that checks intent (where content renders, reload, the second time, two tabs or browsers, a failing network). Their specs start the example's own `server.js` with `WCS_LOCAL=1` on ports 4600 / 4700 / 4800 / 4900 + `TEST_PARALLEL_INDEX`. A new seam app follows the method there; its findings go in that document's log.
- `examples/shared/server.js` is the shared static-file + JSON API core; each demo's `server.js` is a thin file declaring only its own routes. `websocket-chat/shared/` keeps its own self-contained server (needs the `ws` dependency), and so does `ssr/` (renders with `@wcstack/server`).
- Single-package demos live in that package's own `examples/` (e.g. `fetch` has `pagination` / `users-crud` / `infinite-scroll`, `speech` has `speech-echo` / `speak-highlight`, `defined` has `defined-loader`, `midi` has `midi-fader`, `view-transition` has `list-transitions`, `state` has its basics).
- All state-based demos load packages via CDN one-liners (`https://esm.run/@wcstack/<pkg>/auto`); signals demos import from the single `@wcstack/signals/dom` CDN entry (mixing `.`/`.dom` entries on one CDN page duplicates the reactive core).

## Docs & Design Notes

`docs/` contains design documents, implementation plans, and spec proposals (e.g. tag-design notes, `signals-migration-plan.md`, `spec-proposal-*.md`, `timing-and-firing-contract.md`, `async-io-node-guidelines.md`). Consult the relevant doc before extending a component's behavior or its protocol. Per-package `README.md`/`README.ja.md` are the normative references for that package — update both (the unscoped `wcstack` package has an English README only). A README on main describes the next release, so write a behavior that is not on npm yet with its version and a mark — `Since 4.3 (not released yet)` / `4.3（未リリース）から` — never a bare unreleased version: `scripts/unreleased-marks.mjs --check` (CI) refuses one, and a stable release strips the marks of its own major.minor (and refuses one of another version). The 4.0 work was planned and recorded in `docs/state-engine-rewrite/` (start with `v4-remaining.ja.md`), and `docs/migration-v4.md` / `.ja.md` is the 3.x → 4.0 guide. 5.0 changes defaults and does not rewrite the engine: `docs/v5-direction-2026-11.md` (Japanese) is the direction, and `docs/migration-v5.md` / `.ja.md` is what a 4.x page writes so that it does the same on 5.0.

The AI app-building skill (`wcstack-app`) lives in the separate [wcstack/wcstack-skill](https://github.com/wcstack/wcstack-skill) repository. When changing `data-wcs` syntax, the wc-bindable / command-token / event-token protocols, or router attributes/behavior, update that skill's references to match (its plugin version tracks the wcstack release it was verified against).

## Module System

All packages use `"type": "module"` (ESM only); no package ships a CommonJS entry point. The only `.cjs` files are bundled Node tools: `@wcstack/lint`'s `dist/cli.cjs`, `@wcstack/typescript`'s `schema-core.cjs` / `tsc-core.cjs`, and the vscode-wcs extension's esbuild output.
