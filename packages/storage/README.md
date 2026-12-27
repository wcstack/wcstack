# @wcstack/storage

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/storage` is a headless storage component for the wcstack ecosystem.

It is not a visual UI widget.
It is an **I/O node** that connects browser storage (localStorage / sessionStorage) to reactive state.

When combined with `@wcstack/state`, `<wcs-storage>` can be bound directly through a path contract:

- **Input / Command Surface**: `storage-key`, `type`, `trigger`
- **Output State Surface**: `value`, `loading`, `error`, `errorInfo`

This means you can express browser storage persistence declaratively in HTML, without writing `localStorage.getItem()`, `JSON.parse()`, or serialization glue code in the UI layer.

`@wcstack/storage` follows the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`StorageCore`) handles storage read/write and cross-tab sync
- **Shell** (`<wcs-storage>`) connects that state to the DOM
- Frameworks and binding systems consume it via the [wc-bindable-protocol](https://github.com/wc-bindable-protocol/wc-bindable-protocol)

## Why this exists

Frontend applications frequently use localStorage / sessionStorage for persisting user settings and session data. Yet the glue code — reading, JSON parsing, saving, error handling — follows the same pattern every time.

`@wcstack/storage` moves that glue code into a reusable component and exposes the stored value as bindable state.

The flow with `@wcstack/state`:

1. `<wcs-storage>` auto-loads from storage on connection
2. `value` is bound to the UI via `data-wcs`
3. State changes are automatically written back to storage
4. Changes from other tabs are automatically detected

Persistence becomes a **state transition**, not imperative glue code.

## Install

```bash
npm install @wcstack/storage
```

## Quick Start

### 1. Primitive value auto-save

Primitive values (strings, numbers, booleans) work with just a `value` binding for two-way persistence.

```html
<script type="module" src="https://esm.run/@wcstack/storage/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      // up to 4.x null is what an empty key loads as — seed the element's real
      // initial value, not a convenient one (see "5. Load-before-bind" below)
      username: null,
    };
  </script>
</wcs-state>

<wcs-storage storage-key="username" data-wcs="value#init=element: username"></wcs-storage>

<input data-wcs="value: username" placeholder="Username">
<p>Saved: <span data-wcs="textContent: username"></span></p>
```

This is the default mode:

- Set a `storage-key` to auto-load on connection
- Bind to `value` for two-way persistence
- Optionally bind `loading` and `error` as well
- Add `#init=element` to the `value` binding so the stored value wins the initial sync — see [5. Load-before-bind](#5-load-before-bind-initelement) for why. Since 5.0 the element wins it without the modifier, and a key that is not stored leaves the seed; the examples here keep `#init=element`, which does the same on 4.x

### 2. Persisting a form as one object

The most common shape: several inputs, one storage key, restored on reload. Give the state an **accessor pair** — a getter that assembles the object and a setter that takes it apart — and bind `value#init=element` to it:

```html
<wcs-state>
  <script type="module">
    export default {
      form: { name: "", email: "" },

      // Save path. Reading each field *by path* makes the getter re-evaluate
      // whenever any of them changes; the new object flows into <wcs-storage>'s
      // value, which saves it (write-through).
      get formSnapshot() {
        return { name: this["form.name"], email: this["form.email"] };
      },
      // Restore path. The persisted object arrives here on load (null for an empty key).
      set formSnapshot(v) {
        if (v) this.form = { ...this.form, ...v };
      },
    };
  </script>
</wcs-state>

<wcs-storage storage-key="signup-form" type="local"
  data-wcs="value#init=element: formSnapshot"></wcs-storage>

<input data-wcs="value: form.name" placeholder="Name">
<input data-wcs="value: form.email" type="email" placeholder="Email">
```

**Flow:**

1. On connection `<wcs-storage>` loads the key; `#init=element` writes the loaded object to `formSnapshot` → the setter fills `form` → the inputs show the restored values
2. Typing writes `form.name` → `formSnapshot` is dirty → its binding applies the new object to `value` → saved
3. The save's own `value` event is dispatched while state writes `value`, with the same object: it is state's own write coming back, which is not written to the state ([the rule](../state/README.md#what-the-element-writes-back-propertiesgetter)). The setter runs on load, and when another tab saves the key — its object is a new one. Across tabs the key is one unit: the last save wins. After the setter the getter's object is saved in turn, which ends there as long as it is the text that arrived — it is with the fixed fields above. A setter that merges (`{ ...this.drafts, ...v }`) needs a getter that writes the keys in one order (`Object.fromEntries(Object.entries(this.drafts).sort())`): without it, two tabs that save at the same moment answer each other over and over (what ends it is below)

Five details that are easy to get wrong:

- A draft that belongs to one window (a form half filled in) wants `type="session"`: it survives a reload, and a second tab gets its own. With `localStorage` (the default) the second tab's typing replaces the first tab's draft as it is saved. A draft that belongs to a record (a reply to a ticket) wants a key per record instead (`key: draftKey` with a getter on the record's id), usually in `localStorage`: one fixed key carries the draft from record to record, and session storage is lost with the tab and copied into a duplicated one ([Pages that stay open](../../docs/long-lived-pages.md)).

- Read fields as `this["form.name"]`, **not** `this.form.name`. The second form registers a dependency on `form` only (`.name` is a plain property access on the returned object), so editing a field never re-evaluates the getter — see [Dependency tracking boundaries](../state/README.md#dependency-tracking-boundaries).
- A stored value outlives a deploy. The key holds what the previous version of the app saved, and a tab still open on the previous version receives what the new one saves (the `storage` event), and the reverse — without a word when the shape changed. **Change the key with the shape**, and read the old key once where the state is built, to seed the new one. Do not keep the key and migrate in the setter: what another tab saved goes through the setter, the getter's object is saved in turn, and when that is not the text that arrived, the other tab takes it in and saves its own. Two tabs with two shapes answer each other thousands of times a second, and what the user types is overwritten. So do two tabs of one version when the getter's text is new each time: a random id, a time stamp.

  Since 4.36 the element ends such an exchange; before, it went on until a tab was closed. After 100 saves in a row in answer to another tab, it saves no more of its answers: each goes to `error` (`errorInfo.code` is `save-loop`), and the console says it once (`[wcs/storage-save-loop]`). What the page itself changes is saved as before. The other tab's answer can still replace what the user typed, once per change, so change the key all the same.
- Nothing checks the stored value unless you ask: a text that is not JSON arrives as that string, an object of another shape arrives as it is, and `error` stays `null`. Give the element `json` and `validate` ([below](#checking-what-is-stored), since 5.1 (not released yet)). A setter can refuse a value too, but the getter's object — the form as it was seeded — is saved over it right after, and the stored text is gone.

- With an empty key the first load saves the seed object once. On 4.x `null` goes through the setter, and a write to an accessor pair always re-evaluates the getter; since 5.0 the key reads `undefined`, and the binding applies the getter's object to the element instead. Either way nothing persisted is ever overwritten — a stored object is restored, then re-saved unchanged.

Why not bind `value` straight to `form`? A binding is re-applied only when its own path is assigned. A write to `form.name` — or, for a list, to `cart.0.quantity` — does not re-apply `value: form`, so the change is never saved: no error, and a reload brings back the old value. The getter above reads every field by path, so it re-evaluates on each edit. A list works the same way: a row getter that returns what to save and `$getAll` to collect it (`get "cart.*.saved"() { … }`, `get savedCart() { return this.$getAll("cart.*.saved", []); }`). `wcs-validate` reports the direct form as `wcs/input-nested-write`. On a page that pins `@wcstack/state` or this package to 4.x it also reports `#init=element` on a slot seeded with anything but `null` (`wcs/storage-init-seed`) and an accessor pair bound without `#init=element`, whose getter's starting value is saved over the stored one (`wcs/storage-seed-clobber`); 5.0 does neither (since 5.0).

This pattern is fixed by `packages/storage/__tests__/integration.accessorPairForm.test.ts` against the real `@wcstack/state`.

#### Saving on demand

To save at a moment of your choosing — a Save button — instead of on every change, give the element a slot of its own and assign it when you choose. Assigning the bound path saves; the element writes the same path when it loads the key, and when another tab saves it:

```html
<wcs-state>
  <script type="module">
    export default {
      settings: { theme: "light", lang: "en" },
      saved: null,   // what the key holds

      $watch: {
        // the stored settings arrived: at start, or another tab saved
        saved(value) { if (value) this.settings = { ...value }; },
      },
      save() {
        this.saved = { ...this.settings };
      },
    };
  </script>
</wcs-state>

<wcs-storage storage-key="app-settings" data-wcs="value#init=element: saved"></wcs-storage>

<select data-wcs="value: settings.theme">
  <option value="light">Light</option>
  <option value="dark">Dark</option>
</select>

<select data-wcs="value: settings.lang">
  <option value="en">English</option>
  <option value="ja">日本語</option>
</select>

<button data-wcs="onclick: save">Save</button>
```

**Flow:**

1. On connection `<wcs-storage>` loads the key; `#init=element` writes the stored object to `saved` (the slot is seeded `null`, so nothing is saved over it) → the `$watch` copies it into `settings` → the selects show it
2. The user changes the theme → `settings.theme` updates; nothing is saved
3. Save → `saved` is assigned a copy → its binding applies it to `value` → saved
4. Another tab saves the key → the element writes `saved` → the `$watch` takes it in

Since 4.25 this section shows this form. The one it showed up to 4.24 — `manual` with `trigger:` bound to a getter that returns `true` — did not work as written: the element writes `trigger` back when it has saved, a getter cannot take the write, so every change logged `[wcs/path-readonly]`; and `manual` loads nothing, so the saved settings never came back after a reload. `wcs-validate` reports that binding (`wcs/path-readonly`). `manual` and `trigger` are for a page that drives the element itself — it calls `load` and `save` when it chooses, and nothing is loaded for it at start ([Element Reference](#element-reference)).

#### Checking what is stored

Since 5.1 (not released yet). What a key holds can be of another shape than the page expects: another version of the app saved it, a write was cut short, somebody edited it. `json` and `validate` refuse it before it reaches the state, and `rejected` keeps the text:

```html
<wcs-storage storage-key="tasks" json
  data-wcs="validate: isTasks; value: tasks; rejected: damaged"></wcs-storage>
<p data-wcs="hidden: damaged|not">The saved tasks could not be read, and are not used.</p>
```

```javascript
export default {
  tasks: [{ name: "First task" }],
  damaged: null,
  isTasks(value) { return Array.isArray(value) && value.every((t) => typeof t?.name === "string"); },
};
```

- `json` (attribute) refuses a text that is not JSON. Strings are saved as JSON too then (`"hello"` with its quotes), so the element reads back what it saved; a string an earlier version saved without `json` is refused.
- `validate` (property) is a function of the parsed value that answers at once. Anything it does not answer truthily, or an exception, refuses the value. A key that is not stored is not checked.
- **Write `validate:` before `value:`.** Bindings are applied in the order written: after `value:`, the first load's value is in the state before it is checked. `wcs-validate` reports it (`wcs/storage-validate-after-value`).
- A refused value counts as nothing stored: `value` is `undefined`, so the state keeps its initial value — which is then saved over the key. `rejected` still holds the stored text: show it, keep it under another key, offer it as a file. It goes back to `null` when a load reads a value that is taken.
- `error` / `errorInfo` say why (`code` `invalid-data`, phase `execute`, not recoverable), but the save that follows clears them: use `rejected` in the page.
- When another tab saves something that is refused, this tab keeps the value it has, and `rejected` and `error` tell what came.

### 3. Using sessionStorage

Use `type="session"` for sessionStorage:

```html
<wcs-state>
  <script type="module">
    export default { sessionData: null };
  </script>
</wcs-state>

<wcs-storage storage-key="session-data" type="session"
  data-wcs="value#init=element: sessionData">
</wcs-storage>

<p data-wcs="textContent: sessionData"></p>
```

### 4. Cross-tab sync

localStorage changes are automatically detected from other tabs:

```html
<wcs-state>
  <script type="module">
    export default {
      // see "5. Load-before-bind" below
      sharedCounter: null,
    };
  </script>
</wcs-state>

<wcs-storage storage-key="shared-counter"
  data-wcs="value#init=element: sharedCounter">
</wcs-storage>

<!-- Changes from other tabs update this value automatically -->
<p data-wcs="textContent: sharedCounter"></p>
```

> **Note**: The `storage` event only fires for changes made in other tabs of the same origin. Since sessionStorage is not shared across tabs, cross-tab sync only works with localStorage.

### 5. Load-before-bind: `#init=element`

**Since 5.0** the element declares `value` as `initial: "target"` ([the state's authority table](../state/README.md#binding-authority-init)): the stored value wins the first sync with a plain `value: todos`, and a key that is not stored reads `undefined` and leaves the seed (which is then saved). With `#init=element`, a key that is not stored leaves the seed too. A value the page writes after the state loaded, before the element is defined, is not a seed: the state's wins. What follows is the 4.x story, and the form that works on both.

`<wcs-storage>` loads and announces the persisted value in its own `connectedCallback`. Depending on script loading, that can happen **before** `<wcs-state>` finishes attaching its bindings — with two consequences:

1. **Clobber**: `value` is the one *bidirectional* member on this element, so its default binding authority is `state`. The initial state→element apply writes the state slot's seed into `value`, and the write-through save **overwrites the persisted data on every reload**.
2. **Missed load**: the value event announcing the loaded data fired before anyone was listening, so the state slot can stay at its seed.

One modifier closes both. `#init=element` makes the **element** the authority for the initial sync:

```html
<wcs-state>
  <script type="module">
    export default {
      // An empty key loads as null, so that is the honest seed. Reads go
      // through a normalizing getter instead of a convenient [] seed.
      todos: null,
      get list() {
        return Array.isArray(this.todos) ? this.todos : [];
      },
    };
  </script>
</wcs-state>

<wcs-storage storage-key="todos" type="local" data-wcs="value#init=element: todos"></wcs-storage>
```

- `#init=element` **skips the initial state→element write** (no clobber) and **pulls the element's current `value` into the state slot** (no missed load).
- Authority governs the *initial sync only*: every later `todos` assignment still flows state→element, so auto-save keeps working.
- Seed the slot with the element's real initial value (`null` for an empty key) and null-guard reads through a derived getter. On 4.x a convenient `[]` / `""` seed does not survive the initial pull anyway; since 5.0 it does.
- Direction-aware initial sync is always on since 5.0. Up to 4.x it could be turned off (`$behavior: { enableDirectionalInitialSync: false }`), and then `#init=` threw.
- Working examples: `examples/state-cross-tab-todo`, `examples/state-color-palette`.

## State Surface vs Command Surface

`<wcs-storage>` exposes two kinds of properties.

### Output State (bindable state)

Represents the current storage value and is the CSBC main surface:

| Property | Type | Description |
|----------|------|-------------|
| `value` | `any` | Value stored in storage |
| `loading` | `boolean` | `true` during read/write |
| `error` | `WcsStorageError \| Error \| null` | Storage operation error |
| `errorInfo` | `WcsIoErrorInfo \| null` | Serializable failure taxonomy (stable `code` / `phase` / `recoverable`), derived from `error`. Additive — the `error` shape is unchanged. |
| `rejected` | `string \| null` | The stored text `json` / `validate` refused, until a load reads a value that is taken ([Checking what is stored](#checking-what-is-stored)). Since 5.1 (not released yet) |

### Input / Command Surface

Controls storage operations from HTML, JS, or `@wcstack/state` bindings:

| Property | Type | Description |
|----------|------|-------------|
| `storageKey` | `string` | Storage key (the attribute `storage-key`; since 4.6). Its one name since 5.0: [`key` is gone](#key-is-gone-50) |
| `type` | `"local" \| "session"` | Storage type |
| `json` | `boolean` | What is stored has to be JSON. Since 5.1 (not released yet) |
| `validate` | `((value) => boolean) \| null` | What is stored is used only where this answers true; bind it before `value:`. Since 5.1 (not released yet) |
| `value` | `any` | Setting this auto-saves (when not `manual`) |
| `trigger` | `boolean` | One-way save trigger |
| `manual` | `boolean` | Disables auto-load and auto-save |

**`null` and `undefined`.** The inputs backed by an attribute (`storageKey`, `type`, `manual`) take `null` as "clear": the attribute is removed and the input falls back to its default (no key, `local`, not manual). `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"`. (`@wcstack/state` writes `undefined` after a value since 5.0, as React 19 does when a prop that had a value is removed; a direct assignment can too.) `value = null` removes the key from storage (in `manual` mode it stages `null` for the next save); `value = undefined` does nothing — the stored entry is kept and nothing is staged. `trigger` ignores both.

## CSS styling with `:state()`

`<wcs-storage>` reflects two boolean output states onto its
[`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style it directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required.

| State | On when |
|-------|---------|
| `loading` | `wcs-storage:loading-changed` fires with `true` (cleared on `false`) |
| `error` | `wcs-storage:error` fires with a non-`null` detail (cleared on `null`) |

```css
wcs-storage:state(loading) ~ .spinner { display: block; }
wcs-storage:state(loading) ~ .spinner { display: none; } /* default */

form:has(wcs-storage:state(error)) .banner { display: block; }
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but `<wcs-storage>` itself keeps working normally
(graceful degradation, never-throw).

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-storage:not(:defined)` instead.

### Debugging

Custom states are invisible in DevTools' Elements panel and `attachInternals()`
cannot be called twice, so there is no console way to inspect them directly.
Two debug-only aids are provided for that:

- `el.debugStates` — a **snapshot** array of the currently-on state names
  (e.g. `["loading"]`). It is not part of `wc-bindable` (not a bind target)
  and its shape is not a guaranteed contract — use it for debugging only.
- The `debug-states` attribute (opt-in, default off) mirrors state changes
  onto `data-wcs-state-loading` / `data-wcs-state-error` attributes on the
  element, so the Elements panel highlights them as they toggle:

  ```html
  <wcs-storage storage-key="prefs" debug-states></wcs-storage>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attributes exist purely to make state changes visible while debugging with
DevTools open; they are not a supported styling hook.

## Architecture

`@wcstack/storage` follows the CSBC architecture.

### Core: `StorageCore`

`StorageCore` is a pure `EventTarget` class. It encapsulates:

- Storage read, write, and remove
- Automatic JSON serialization / deserialization
- Cross-tab sync via `storage` event
- `wc-bindable-protocol` declaration

It works headlessly in any runtime that supports `EventTarget` and `localStorage` / `sessionStorage`.

### Shell: `<wcs-storage>`

`<wcs-storage>` is a thin `HTMLElement` wrapper around `StorageCore`. It adds:

- Attribute / property mapping
- DOM lifecycle integration (auto-load on connect, cleanup on disconnect)
- Auto-save via the `value` setter
- Declarative execution helpers like `trigger`

This separation keeps storage logic portable while enabling natural integration with DOM-based binding systems like `@wcstack/state`.

### Target injection

Core uses **target injection** to fire events directly on the Shell, avoiding event re-dispatch.

## Headless usage (Core only)

`StorageCore` can be used standalone without DOM. It declares `static wcBindable`, so you can subscribe to state with `bind()` from `@wc-bindable/core` — the same mechanism used by framework adapters:

```typescript
import { StorageCore } from "@wcstack/storage";
import { bind } from "@wc-bindable/core";

const core = new StorageCore();

const unbind = bind(core, (name, value) => {
  console.log(`${name}:`, value);
});

core.key = "my-data";
core.load();

unbind();
```

### Auto JSON serialization

`StorageCore` automatically serializes and deserializes based on data type:

| Type on save | Format in storage | Type on load |
|-------------|-------------------|-------------|
| Object / Array | `JSON.stringify()` result | `JSON.parse()` result |
| String | As-is | Parsed if valid JSON, otherwise the raw string |
| Number / boolean | `JSON.stringify()` result | `JSON.parse()` result |
| `null` / `undefined` | Key removed | `undefined` — a key not stored, since 5.0; `null` up to 4.x |
| A `Blob` / `File`, a `Map` / `Set`, binary data (anywhere in the value) | `{}` (JSON keeps none of them) | an empty object |

This is the Core's `save(value)`. A recorded clip or a picked file kept in a saved draft comes back as `{}` after a reload; keep such values out of the stored one (IndexedDB or a server keeps them). Since 4.5 a save that holds one warns once per element (`[wcs/storage-unserializable]`), naming what and where. The element's `value` setter removes the key on `null` but ignores `undefined` (see [Input / Command Surface](#input--command-surface)).

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## Element Reference

### `<wcs-storage>`

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `storage-key` | `string` | — | Storage key (since 4.6) |
| `type` | `"local" \| "session"` | `local` | Storage type |
| `json` | `boolean` | `false` | What is stored has to be JSON: another text is refused, and strings are saved as JSON. Since 5.1 (not released yet) |
| `manual` | `boolean` | `false` | Disables auto-load and auto-save |

| Property | Type | Description |
|----------|------|-------------|
| `value` | `any` | Storage value (auto-saves on set) |
| `loading` | `boolean` | `true` during read/write |
| `error` | `WcsStorageError \| Error \| null` | Error info |
| `errorInfo` | `WcsIoErrorInfo \| null` | Failure taxonomy (`code` / `phase` / `recoverable`), derived from `error` |
| `trigger` | `boolean` | Set `true` to execute save |
| `manual` | `boolean` | Manual mode |

| Method | Description |
|--------|-------------|
| `load()` | Load value from storage |
| `save()` | Save current value to storage |
| `remove()` | Remove key from storage |

Since 5.0 the declaration says what `load()`, `save()` and `remove()` requires: `requires: ["storageKey"]` (`StorageCore`'s: `["key"]`) — wc-bindable's hint, a declaration for tooling. A binder still makes the call, and a call without a key is refused as before (`[wcs/command-not-ready]`).

#### `key` is gone (5.0)

Since 5.0 the element's key is `storage-key` (the property `storageKey`) only. Up to 4.x it had a first name, `key`, which React and Vue keep for themselves ([Framework Integration](#framework-integration)); 4.34 announced the removal (`[wcs/v5-migration]`).

An element given a `key` — the attribute, or the property — has no key: it loads nothing and saves nothing. It says so once, as `[wcs/storage-key-removed]`, with the `storage-key` to write; `wcs-validate` reports the markup under the same code (error). Reading the property `key` gives `undefined`. A `key` with the `storage-key`'s own value, written for an older release too, is not told; with another value it is, since 4.x took the `key`. In `@wcstack/state`, `key:` is not a member of the element (`#38`), and a spread (`...: store`) reads `store.storageKey`, not `store.key`. The headless `StorageCore` still takes its `key`.

## wc-bindable-protocol

Both `StorageCore` and `<wcs-storage>` conform to the wc-bindable-protocol, enabling interop with any protocol-aware framework or component.

The declaration follows the full wc-bindable interface model — three independent surfaces:

- **`properties`** — observable outputs that `bind()` subscribes to (`value`, `loading`, `error`, and the Shell's `trigger`)
- **`inputs`** — the settable surface (`storageKey` — the Core's `key` —, `type`, …); declarative metadata that tooling, codegen, and remote proxying read
- **`commands`** — invocable methods (`load`, `save`, `remove`); a binding system such as `@wcstack/state` can invoke them by name

Per the protocol, only `properties` is interpreted by core `bind()`; `inputs` / `commands` (and the `attribute` / `async` hints) are descriptive. They do **not** create implicit two-way data flow.

### Core (`StorageCore`)

`StorageCore` declares the bindable state any runtime can subscribe to, plus its portable input/command surface:

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "value",   event: "wcs-storage:value-changed",
      getter: (e) => e.detail },
    { name: "loading", event: "wcs-storage:loading-changed" },
    { name: "error",   event: "wcs-storage:error" },
    { name: "errorInfo", event: "wcs-storage:error-info-changed" },
    { name: "rejected", event: "wcs-storage:rejected-changed" },
  ],
  inputs: [
    { name: "key" },
    { name: "type" },
    { name: "json" },
    { name: "validate" },
  ],
  commands: [
    { name: "load" },
    { name: "save" },
    { name: "remove" },
  ],
};
```

Headless consumers call `core.load()` / `core.save(value)` directly — no `trigger` needed.

### Shell (`<wcs-storage>`)

The Shell extends the Core declaration with the `trigger` output and the DOM-driven input surface; `commands` (`load` / `save` / `remove`) are inherited unchanged:

```typescript
static wcBindable = {
  ...StorageCore.wcBindable,
  properties: [
    ...StorageCore.wcBindable.properties,
    { name: "trigger", event: "wcs-storage:trigger-changed" },
  ],
  inputs: [
    { name: "storageKey" },
    { name: "type" },
    { name: "json" },
    { name: "validate" },
    { name: "value" },
    { name: "manual" },
    { name: "trigger" },
  ],
};
```

The Shell's inputs intentionally carry no `attribute` hint: the `storageKey` / `type` / `manual` setters already reflect to their attributes, so a binding system that mirrors `inputs[].attribute` would set the attribute twice.

## TypeScript Types

```typescript
import type {
  WcsStorageError, WcsStorageCoreValues, WcsStorageValues, StorageType
} from "@wcstack/storage";
```

```typescript
type StorageType = "local" | "session";

// Storage operation error
interface WcsStorageError {
  operation: "load" | "save" | "remove" | "type";
  message: string;
}

// Core (headless) — 3 state properties
interface WcsStorageCoreValues<T = unknown> {
  value: T;
  loading: boolean;
  error: WcsStorageError | Error | null;
}

// Shell (<wcs-storage>) — extends Core with trigger
interface WcsStorageValues<T = unknown> extends WcsStorageCoreValues<T> {
  trigger: boolean;
}
```

## Why it works well with `@wcstack/state`

`@wcstack/state` uses path strings as the sole contract between UI and state.
`<wcs-storage>` fits naturally into this model:

- `<wcs-storage>` auto-loads from storage on connection
- `value` is bound to a state path, reflected in the UI
- User interactions update state, which auto-saves back to storage
- State survives page reloads
- The binding takes `#init=element` and the slot starts as `null` (Quick Start 5), so a reload never overwrites what was saved — since 5.0 a plain `value:` binding does the same

Persistence looks just like any other state update.

## Framework Integration

`<wcs-storage>` is CSBC + `wc-bindable-protocol`, so it works in any framework via thin `@wc-bindable/*` adapters.

**Write `storage-key` in a framework's template, not `key`** (since 4.6). React and Vue keep `key` for themselves and never hand it to the element: `<wcs-storage key="…">` in JSX or a Vue template has no key, so it loads and stores nothing, and the element warns `[wcs/command-not-ready]` at its first save. `storage-key` (the property `storageKey`) reaches the element in every framework, and is the one name since 5.0; the examples below use it. On 4.5 and earlier, set the property through a ref: `el.key = "app-settings"`.

### React

```tsx
import { useWcBindable } from "@wc-bindable/react";
import type { WcsStorageValues } from "@wcstack/storage";

interface Settings { theme: string; lang: string; }

function SettingsPanel() {
  const [ref, { value: settings, loading, error }] =
    useWcBindable<HTMLElement, WcsStorageValues<Settings>>();

  return (
    <>
      <wcs-storage ref={ref} storage-key="app-settings" />
      {loading && <p>Loading...</p>}
      {settings && <p>Theme: {settings.theme}</p>}
    </>
  );
}
```

**Saving from React.** Do not pass `value` as a prop built in the render (`value={{ q, page }}`). Each render writes a new object, each write saves and announces `value`, and the adapter's update renders again: React stops with "Maximum update depth exceeded". The first render would also write the empty defaults over what was stored. Read the stored value once, then write only when a field changed:

```tsx
type StorageElement = HTMLElement & { value: Filters | null };

function FilterStore({ filters, onRestore }: { filters: Filters; onRestore: (f: Filters) => void }) {
  const el = useRef<StorageElement | null>(null);
  const [restored, setRestored] = useState(false);
  // The element loads when it connects, and its ref runs after that: read the stored value once.
  const ref = useCallback((node: StorageElement | null) => {
    el.current = node;
    if (node === null) return;
    if (node.value) onRestore(node.value);
    setRestored(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Save after the read, and only when a field changed: the dependencies are the fields, not an object.
  useEffect(() => {
    if (restored && el.current) el.current.value = { q: filters.q, page: filters.page };
  }, [restored, filters.q, filters.page]);
  return <wcs-storage ref={ref} storage-key="inv-filters" />;
}
```

`@wcstack/state` does the same with `value#init=element` ([§5](#5-load-before-bind-initelement)).

**Following other tabs.** Another tab's save arrives as `wcs-storage:value-changed`. Listen to it on the element, and skip the events your own save dispatches (they fire during the assignment). Applying the adapter's `value` instead brings your own save back a render late, and it undoes what was typed in between: typing "bolt" quickly saved and applied "bol" and "bolt" in turn without end.

```tsx
const saving = useRef(false);
useEffect(() => {
  const node = el.current;
  if (!node) return;
  const onChange = (e: Event) => {
    const v = (e as CustomEvent<Filters | null>).detail;
    if (!saving.current && v) onRestore(v);
  };
  node.addEventListener("wcs-storage:value-changed", onChange);
  return () => node.removeEventListener("wcs-storage:value-changed", onChange);
}, []); // eslint-disable-line react-hooks/exhaustive-deps
// and in the effect that saves:
//   saving.current = true; try { el.current.value = { q: filters.q, page: filters.page }; } finally { saving.current = false; }
```

[`examples/fw-inventory`](../../examples/fw-inventory/) keeps its filters this way.

### Vue

```vue
<script setup lang="ts">
import { useWcBindable } from "@wc-bindable/vue";
import type { WcsStorageValues } from "@wcstack/storage";

interface Settings { theme: string; lang: string; }

const { ref: settings, values } = useWcBindable<HTMLElement, WcsStorageValues<Settings>>();
</script>

<template>
  <wcs-storage ref="settings" storage-key="app-settings" />
  <p v-if="values.loading">Loading...</p>
  <p v-else-if="values.value">Theme: {{ values.value.theme }}</p>
</template>
```

Name the template ref statically (`ref="settings"`): in `<script setup>` a `:ref="…"` binding gets the ref unwrapped, `null`, and the adapter never binds.

### Svelte

```svelte
<script>
import { wcBindable } from "@wc-bindable/svelte";

let settings = $state(null);
let loading = $state(false);
</script>

<wcs-storage storage-key="app-settings"
  use:wcBindable={{ onUpdate: (name, v) => {
    if (name === "value") settings = v;
    if (name === "loading") loading = v;
  }}} />

{#if loading}
  <p>Loading...</p>
{:else if settings}
  <p>Theme: {settings.theme}</p>
{/if}
```

### Solid

```tsx
import { createWcBindable } from "@wc-bindable/solid";
import type { WcsStorageValues } from "@wcstack/storage";

interface Settings { theme: string; lang: string; }

function SettingsPanel() {
  const [values, directive] = createWcBindable<WcsStorageValues<Settings>>();

  return (
    <>
      <wcs-storage ref={directive} storage-key="app-settings" />
      <Show when={!values.loading} fallback={<p>Loading...</p>}>
        <p>Theme: {values.value?.theme}</p>
      </Show>
    </>
  );
}
```

### Vanilla — direct `bind()`

```javascript
import { bind } from "@wc-bindable/core";

const storageEl = document.querySelector("wcs-storage");

bind(storageEl, (name, value) => {
  console.log(`${name} changed:`, value);
});
```

## Optional DOM Triggering

When `autoTrigger` is enabled (default), clicking an element with a `data-storagetarget` attribute executes `save()` on the corresponding `<wcs-storage>`:

```html
<button data-storagetarget="settings-store">Save Settings</button>
<wcs-storage id="settings-store" storage-key="settings" manual
  data-wcs="value: settings"></wcs-storage>
```

## Configuration

```javascript
import { bootstrapStorage } from "@wcstack/storage";

bootstrapStorage({
  autoTrigger: true,
  triggerAttribute: "data-storagetarget",
  tagNames: {
    storage: "wcs-storage",
  },
});
```

`bootstrapStorage()` throws on an option it does not have, on a value whose type differs from the option's default (`null`, or an array where an object is expected, included), and on a `tagNames` key it does not define or a tag name that is not a string. It checks every option before applying any, so nothing is applied when it throws. An option whose value is `undefined` is skipped.

## Design Notes

- **Since 4.8, a reconnect loads in a microtask.** The first connect loads at once — a binding attached in the same task pulls `value` and expects it loaded. A reconnect loads one microtask later, with the `storage-key` as it is then ([timing contract](../../docs/timing-and-firing-contract.md) §23): `@wcstack/router` puts a route's elements back on a parameter-only navigation before `@wcstack/state` writes the next route's inputs, and loading at once read the previous route's key and published its value for a moment.
- `value`, `loading`, `error` are **output state**
- `storageKey`, `type`, `trigger` are **input / command surface**
- `trigger` is intentionally one-way: writing `true` saves, reset signals completion. `save()` is never-throw (a failure such as an unset key is routed to the `error` property, not thrown); `trigger` is reset to `false` and the completion event fires regardless, so it never gets stuck in the `true` state.
- The `value` setter auto-saves when not in `manual` mode
- **`value` setter vs `save()` / `trigger`**: assigning `value` (non-manual) persists the *assigned* argument (write-through). `save()` and `trigger`, by contrast, persist the *current* `value` — which a prior `load()` or a cross-tab `storage` event may have updated. This means `trigger`/`save()` can write back a value that arrived from another tab.
- **`value` in `manual` mode**: the `value` setter **stages** the value (no storage write) instead of persisting it. `el.value = x` updates the readable value (`el.value === x`) but does **not** touch storage; the actual write happens only via `save()` / `trigger`. This is what makes the `value: …` + `trigger: …` binding pair work — the bound value is staged, then committed on trigger.
- **No echo guard on the non-manual `value` path**: only the *staging* path (the Core `value` setter, used in `manual` mode) skips a same-value `value-changed` re-dispatch. The main non-manual path (`value` setter → `save()`) is deliberately write-through: every assignment persists and re-emits `value-changed`, even when the assigned value equals the current one. This is intentional — the write-through contract above must hold, and same-tab `storage` events do not re-fire, so there is no feedback loop. In a `data-wcs="value: x"` two-way binding the echoed `value-changed` is harmless: `@wcstack/state` dedups the round-trip on its side.
- **`save` command arity**: the headless Core takes `save(value)`, while the Shell exposes `save()` (persists the current value). Both appear under the same `commands` name `save`; the protocol's `commands` metadata is descriptive and arity-less, so this is contractual, not a protocol violation.
- **Invalid `type`**: any `type` attribute other than `"session"` is treated as `"local"`. An invalid value (e.g. `type="sesion"`) falls back to `local` rather than throwing, and the element warns `[wcs/storage-type-invalid]` once per value: the data is kept on disk after the session ends.
- **Runtime `type` change**: changing the `type` attribute after connection updates the Core's storage area for subsequent operations but does **not** re-load from the new area (only `storage-key` changes auto-reload in non-manual mode). Re-load explicitly with `load()` if you need the value from the newly selected area.
- **`error` shape**: on a storage failure, `error` is set to a `WcsStorageError` (`{ operation, message }`) identifying which call failed (`load` / `save` / `remove`, or `type` for an invalid headless `type` assignment). Operations are **never-throw**: calling one with no key does **not** throw — it is surfaced on `error` as `{ operation, message: "key is required." }` (and dispatched as `wcs-storage:error`), and the element warns `[wcs/command-not-ready]`, once until it has a key again (since 4.8; before, once per element). In practice `error` is therefore always either a `WcsStorageError` or `null`; the wider `WcsStorageError | Error | null` type is kept for forward compatibility and consistency with sibling packages.
- **`errorInfo` taxonomy**: an **additive** bindable output (`wcs-storage:error-info-changed`) that classifies the same failure into a serializable `WcsIoErrorInfo` with a stable `code` / `phase` / `recoverable`, without changing the `error` shape. Validation failures (invalid `type` / missing `key`) are `invalid-argument` (phase `start`, not recoverable). A caught storage exception is phase `execute` and classified by its `Error.name`: `QuotaExceededError` → `quota-exceeded` (recoverable — succeeds once space is freed), `SecurityError` → `not-allowed` (storage access denied, not recoverable), anything else → `storage-error`. An answer to another tab that the element no longer saves is `save-loop` (phase `execute`, not recoverable; [§2](#2-persisting-a-form-as-one-object)). A stored value that `json` or `validate` refuses is `invalid-data` (phase `execute`, not recoverable; since 5.1 (not released yet)). `errorInfo` transitions exactly when `error` does (cleared to `null` on any successful operation); the shared `WcsIoErrorInfo` type and the `WCS_STORAGE_ERROR_CODE` constants are exported.
- JSON auto-serialization handles objects, arrays, and primitives transparently
- Saving `null` removes the key from storage (so does the Core's `save(undefined)`); assigning `undefined` to the element's `value` is a no-op that keeps the stored entry. Since 5.0 a key that holds nothing reads `undefined` — a load, `remove()`, a removal in another tab — and a `null` written stays `null` until the next load; up to 4.x all of them read `null`
- Cross-tab sync via `storage` event works only with localStorage. The Shell binds the watcher to its current `storage-key` / `type` on connect (and re-binds on re-attach), so cross-tab sync works even in `manual` mode where no auto-load runs. Changing the `storage-key` attribute after connection always re-syncs the Core key, so cross-tab sync follows the new key even in `manual` mode or when the key is cleared. A successful cross-tab update also clears any stale `error` (just like `load()` / `save()` / `remove()` do at the start of a successful operation), so a fresh value never coexists with a leftover error from an earlier failure.
- `manual` is useful when you want explicit control over save timing

## License

MIT
