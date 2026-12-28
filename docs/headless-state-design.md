# Design: an entry that runs a state without a DOM (`@wcstack/state/headless`)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[日本語](./headless-state-design.ja.md)

- **Status**: in 5.1. Proposed on 2026-12-27; the author took every recommendation of §6 the same day.
- **In one line**: a page's `state.js` computes on a server as it is, with no `<wcs-state>` and no happy-dom.
- **Why**: the study of offering a wcstack app as an MCP server. A tax draft app's `state.js` ran unchanged on Cloudflare Workers, and Muse called it and got the right result (2026-12-27). There was no public entry for it then, so the engine was bundled from `src`.

---

## 1. Usage

```js
import { createHeadlessState } from "@wcstack/state/headless";
import definition from "./state.js";              // the file the page uses

export function calculate(input) {
  const state = createHeadlessState(definition);  // one per request
  state.write((s) => { s.withholding = input.withholding; });
  return state.read((s) => ({ refund: s.refundAmount }));
}
```

| API | What it does |
|---|---|
| `createHeadlessState(definition)` | Makes one state from a copy of the definition |
| `.read(fn)` | Calls `fn(s)` read-only and returns its result. A write throws |
| `.write(fn)` | Calls `fn(s)` writable and returns its result |

`s` is what `this` is in a page's method: paths, getters, `$getAll` and `$resolve` work. A getter read after a write returns the new value, inside the same `fn` too. The names follow `state().read` / `.write` of `@wcstack/testing`. The types use `WcsThis<T>` from `defineState`.

## 2. What runs and what does not

| Declaration | Headless |
|---|---|
| Data, getters / setters, methods, `$getAll`, `$setAll`, `$resolve`, `$update`, `$eq` | Runs |
| `$listKeys`, `$recursion` | Runs (the add-ons are bundled), without the three checks of a `$recursion` declaration that `diagnostics` makes |
| `$watch`, `$stream` | Accepted, never started. A `$stream`'s value stays `initial`. The same as a render by `@wcstack/server` |
| `$connectedCallback`, `$disconnectedCallback` | Not called: no page starts |
| `this.$afterRender(fn)` | Accepted, never called: nothing is drawn |
| `$command.x.emit()` | Returns `[]`: nothing receives it |
| `$stateElement` | `null` |
| Volumes, DCC, `bind-component` (`scopes`) | Not available. `$features: ["scopes"]` throws |

**A value kept up to date by `$watch` stays stale here.** Write a value that can be derived as a getter. The README carries this table.

## 3. The definition is copied

The engine writes into the definition object it is given. On a server every request shares one module, so without a copy **one user's input shows to the next**. The entry always copies, with no option to skip it.

- Plain objects and arrays are copied at every depth. Getters / setters are copied as descriptors.
- Class instances, `Date`s and functions are shared by reference. Changing one in place crosses requests; the README warns of it.
- `structuredClone` is not used: it fails on functions and silently drops a class's prototype.
- The definition's prototype is kept, for a state written as a class.
- The copy of a frozen definition is writable (in the prototype a write threw).

## 4. The output: one self-contained file

`dist/headless.js` is a bundle of its own, like `index.esm.js`. Both ways were built and measured on main (5.0.0), gzip (prototype sizes; as implemented, A is 21,851 B):

| Option | What headless loads | Effect on `split/core.js` |
|---|---|---|
| **A. A self-contained bundle (chosen)** | 21,770 B | None |
| B. An entry in the split build | 27,238 B | 24,820 B to 25,691 B (+3.5 %), past the size gate's +3 % |

With B, sharing cuts the core's chunks differently, and pages that never use headless get heavier. A leaves `core.min.js` (3 B under its limit) unchanged too.

A is 9,206 B for the engine alone, 15,603 B with `temporal`, `list-keys` and `recursion`, and 21,770 B with the error sentences. On a server a sentence is worth more than a bare message number, so they are included.

There is no way to add an add-on later. One from another build is refused (`[wcs/feature-foreign]`), and the remaining ones exist for the DOM.

## 5. What the prototype showed

On plain Node 22, with A:

- 500 random inputs of the tax draft app gave the same results as the bundle of the 4.37.1 engine, which had matched the page in a browser on another 800.
- Two states of one definition, and the definition itself, do not affect each other when a nested array is written.
- One make + write + read takes 0.036 ms (a small state, mean of 20,000). The heap grew by 1.8 MB after 20,000 were dropped.
- A path that does not exist, a write while read-only and a write to a getter without a setter fail with a sentence.
- The engine, `list-keys` and `recursion` do not touch `document`. `temporal` does only where it hears an element connect, which v1 never reaches.

## 6. Decided (2026-12-27, all as recommended)

| | Question | Decision |
|---|---|---|
| **H1** | The name | `@wcstack/state/headless` and `createHeadlessState`. `createState` is already the element's method |
| **H2** | Whether `$watch` and `$stream` run | **Not in v1.** Running them needs an API to connect, disconnect and wait for things to settle, which a computation per request does not need. Add `connect()` when a case asks for it |
| **H3** | The release | 5.1 (an addition only, so a minor) |

## 7. The work

1. `src/headless.ts`, its entry and `.d.ts` in `build.mjs`, and `exports` in `package.json`.
2. `write` is in `mangle.mjs` (`read` is not): **quote both names on the returned object**. In the prototype `write` was shortened and disappeared.
3. Tests without a DOM (`@vitest-environment node`): each row of §2, the isolation of §3, and the same on the built bundle.
4. The entry in `public-surface.test.ts`, and in the size and coupling gates (a change to a gate's input: say why in the PR).
5. The READMEs (both languages), `CHANGELOG.md`, `CLAUDE.md` and wcstack-skill.

## 8. Not part of this design

- How an app declares its MCP tools: decided after a second app has tried it.
- Resolving `<wcs-state src>`, and elements such as `<wcs-fetch>`: running a whole page is the job of `@wcstack/testing` and `@wcstack/mcp`.

## 9. Hearing of a change: `subscribe` and `version` (5.1)

For a page written in React or Vue that computes with the same state file. Decided on 2026-12-27.

| API | What it does |
|---|---|
| `.subscribe(fn)` | Calls `fn()` after a change; returns the function that stops it |
| `.version` | Another value after each change, to compare with `===` only |

| The write | The call |
|---|---|
| In `write(fn)` | Once, before `write` returns, however many writes, nested `write`s included |
| After an `await` in a method | Once per microtask |
| Of the same value, or none | None; `version` stays |
| In a `write` that throws | Once if something was written; the error goes to the caller |
| In a listener | Once, in the next microtask: listeners do not call each other |
| Past the paths (`s.o.x = 1`) | None, as in a page |

**The call comes before `write` returns.** React puts a controlled input's old value back as soon as the event handler has returned. With the call one microtask later, the new value came after that and the caret moved to the end: "XYZ" typed after the second letter of `hello` gave `heXlloYZ`, not `heXYZllo`. `e2e/tests/headless-frameworks.spec.ts` holds it in a real browser.

**`version` is an object, not a counter.** The engine changes arrays and objects in place, so React cannot compare their references; the hook compares `version` for them and the value for a number or a string. A counter could equal the number read next, and that change would be missed.

A listener that throws is reported, and the others are called. There is no subscription to one path: following a getter's dependencies takes what `$watch` runs on. The hooks for React and Vue are examples in the README, not packages.

It is built on the end of the engine's drain (`hooks.drained`), which `write` runs at once when something is queued. The cost is 132 B gzip in `dist/headless.js` and about 0.3 µs per write and read in the prototype, listeners or not. No other entry's behaviour changes.
