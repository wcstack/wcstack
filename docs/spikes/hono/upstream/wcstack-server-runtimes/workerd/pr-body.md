Closes #852. `renderToString()` renders in Cloudflare Workers' runtime, workerd (with `nodejs_compat`). Node, Bun and Deno render as before.

Stacked on #851 (base `feat/server-bun-deno`): review the last commit. Once #851 is merged this retargets to `main`, and CI runs then (`ci.yml` and `e2e.yml` run on pull requests to `main` only), so the checks below were run locally.

## What changes

| in workerd | up to 4.34 (and #851) | this PR |
|---|---|---|
| happy-dom's window | `new Window()` threw in every render: happy-dom puts the realm's built-ins on each window by running a script in a `node:vm` context, and workerd's `node:vm` is a stub whose `Script.runInContext` always throws (`The "contextifiedObject" argument must be an vm.Context`) | the render's window is a `Window` subclass overriding `[PropertySymbol.setupVMContext]`: where `node:vm` cannot run code it copies the same built-ins itself — what happy-dom's own `GlobalWindow` does. Where it can (Node, Bun, Deno) it calls happy-dom's method, so the window is made as before |
| an inline `<script type="module">` state | handed a `data:` URL workerd cannot import: the state failed with "Module not found: data:…" and a hint about Content-Security-Policy | workerd imports no `data:` URL and refuses `eval`, so it cannot run there. During a render in such a runtime `URL.createObjectURL` throws for the state's script, saying to put the state in a file (`<wcs-state src>`) and map it with `resolveModule` |
| `<wcs-state src>` | (worked once the window could be made) | unchanged: the module is uploaded with the Worker and named by `resolveModule` with its path under `/bundle`; `?wcs-render=<n>` gives each render its own instance, as on Node |

The server README (EN/JA) gets a "Cloudflare Workers" section, and the CHANGELOG an entry under Added. `@wcstack/state` is not touched.

## Choices made here

- **An override in the server, not a bundler alias.** In the research the way around it was to alias `vm` to a module doing the copy (wrangler's `alias`). That asks every app to configure it and swaps `node:vm` for the whole bundle; the override stays inside the server and changes nothing where `node:vm` runs code.
- **What is copied mirrors the VM path.** Inside the VM context `globalThis` is the window itself, so a name falls through to the context's built-in, and the names that are no context's built-in (`global`, `GLOBAL`, `root`) or cannot be written there (`Infinity`, `NaN`, `undefined`) stay `undefined` on the window. The fallback copies functions and objects only, never the realm's global. A test builds a window both ways and finds the same kind of value under each of the 55 names (in both, happy-dom then puts its own `AbortController` and `AbortSignal` there).
- **The names are those of happy-dom 21.0.4's `lib/window/VMGlobalPropertyScript.js`, written out in `render.ts`**: the script cannot be read back in workerd (its `vm.Script` keeps no code). A test reads the installed happy-dom's script and compares, so an upgrade that changes it fails there. The overridden method is protected; the symbol is happy-dom's public `PropertySymbol` export.
- **Both capabilities are probed, not read off the platform's name**: `new vm.Script('1').runInContext(vm.createContext({}))`, and `import()` of a base64 `data:` URL, each once per process (`runtimeSupport.ts`). Node 22.19, Bun 1.4.5 and Deno 2.9.6 answer yes to both. The new test replaces that module to take workerd's path on Node.
- **`installGlobals()` called outside a render is unchanged**: the render passes the refusal in, so `@wcstack/testing` and other direct callers keep getting `data:` URLs.

## Verified

- In workerd under `wrangler dev` (wrangler 4.172.0, compatibility date 2026-12-01, `nodejs_compat`), with this change's server build and no `vm` alias:
  - the reproduction in #852: `/` (a `json` state) renders; `/inline` fails with the new message.
  - the probe behind #852 (`json`; `src` rendered twice; in-process and relative `fetch` during a render; `AsyncLocalStorage`): all pass but the inline state, which fails with the new message.
  - the ssr-news seam app moved to Hono (research, not in this repository), with its `vm` alias taken out: wcstack's ssr-news spec plus one of its own, 14 tests, passed by default, with the render's requests over HTTP, and under its CSP — 13 runs in all. (The first two runs lost 2 and 3 tests to a `wrangler dev` that exited at start-up — workerd's `SQLITE_BUSY` on the `.wrangler/state` several wranglers in one folder shared — which the app's launcher now avoids with a `--persist-to` per port.) Its log shows no cleanup step failing.
- The same app over this build in Node 22.19, Bun 1.4.5 and Deno 2.9.6: 14 tests each, also with the render's requests over HTTP.
- `node scripts/verify.mjs --base feat/server-bun-deno --worktree --heavy`: passed for server (lint, build, `test:coverage`). `gate-changes`: no gate input touched. `diff-checklist`: nothing triggered. `unreleased-marks --check`: passed.
- `packages/server`: 162 tests (154 + 8 in the new `render.workerd.test.ts`).
- e2e (Chromium) over rebuilt router, server, state and testing: `ssr-example`, `ssr-news`, `ssr-router`, 26 passed.
- `packages/testing`: 60 passed over dists built from source. (Over the committed dists one test fails, as on #851's branch: it expects #851's `createObjectURL`.)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
