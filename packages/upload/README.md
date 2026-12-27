# @wcstack/upload

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

`@wcstack/upload` is a declarative file upload component for the wcstack ecosystem.

It is not a visible UI widget.
It is a hidden **upload I/O node** that turns file upload into bindable state.

With `@wcstack/state`, `<wcs-upload>` exposes a small async state surface:

- input / command surface: `files`, `trigger`
- configuration surface: `url`, `method`, `field-name`, `body`, `accept`, `max-size`, `manual`, `multiple`
- request headers: `<wcs-upload-header>` children (since 4.9; see [`<wcs-upload-header>`](#wcs-upload-header))
- output state surface: `value`, `loading`, `progress`, `error`, `status`

This means file upload can be expressed as state transitions and DOM bindings instead of ad-hoc `XMLHttpRequest` glue code.

`@wcstack/upload` follows the [CSBC](https://github.com/csbc-dev/arch/blob/main/README.md) (Core / Shell / Binding Contract) architecture:

- **Core** (`UploadCore`) handles XHR upload, progress tracking, abort, and async state
- **Shell** (`<wcs-upload>`) exposes that state as a custom element and DOM-facing runtime surface
- **Binding Contract** (`static wcBindable`) declares observable `properties`, writable `inputs`, and callable `commands`

## Why this exists

File upload usually spreads across too many places:

- file input handling
- `FormData` creation
- progress events
- loading flags
- error handling
- abort on disconnect

`@wcstack/upload` moves that logic into a reusable component and exposes the result as bindable state.

## Install

```bash
npm install @wcstack/upload
```

## Quick Start

### 1. Auto upload when files are assigned

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>

<wcs-upload id="avatar-upload" url="/api/upload"></wcs-upload>
<input id="avatar-input" type="file" accept="image/*">

<script type="module">
  const upload = document.getElementById("avatar-upload");
  const input = document.getElementById("avatar-input");

  input.addEventListener("change", () => {
    upload.files = input.files;
  });

  upload.addEventListener("wcs-upload:progress", (event) => {
    console.log("progress", event.detail);
  });

  upload.addEventListener("wcs-upload:response", (event) => {
    console.log("uploaded", event.detail.value);
  });
</script>
```

Default behavior:

- assigning `files` starts upload immediately
- files are sent as `multipart/form-data`
- request method defaults to `POST`
- field name defaults to `file`

### 2. Manual upload with `trigger`

Use `manual` when you want to choose files first and upload later.

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>

<wcs-upload id="resume-upload" url="/api/upload" manual></wcs-upload>

<input id="resume-input" type="file">
<button id="resume-button">Upload</button>

<script type="module">
  const upload = document.getElementById("resume-upload");
  const input = document.getElementById("resume-input");
  const button = document.getElementById("resume-button");

  input.addEventListener("change", () => {
    upload.files = input.files;
  });

  button.addEventListener("click", () => {
    upload.trigger = true;
  });
</script>
```

`trigger` is a one-way command surface:

- writing `true` starts `upload()`
- after completion it resets itself to `false`
- that reset dispatches `wcs-upload:trigger-changed`

Only the `false` reset is observable: the `true` transition (upload start) does **not** dispatch `wcs-upload:trigger-changed`. A binding system writes `true` to start and observes the single `false` edge to know the command finished. This is the same trade-off as `@wcstack/fetch`'s `trigger`.

**`files` are used up by an upload**, as `@wcstack/fetch`'s `body` is: once an upload settles (success, failure or abort), `files` goes back to `null` and `wcs-upload:files-changed` carries it, so a two-way `files:` binding clears its path too. To retry, assign the files again, then write `trigger`. And `trigger` reads `url` and `files` when it is written: in one `data-wcs`, write it after them (`url: …; files: …; trigger: …` — bindings apply in the order written). A `trigger` (or `upload()`) without files or a `url` sends nothing and sets no `error`; since 4.5 it warns (`[wcs/command-not-ready]`), once per reason until an upload is sent again (since 4.8; before, once per element and reason). Since 4.6, files assigned to an automatic `<wcs-upload>` that has no `url` yet wait for it and are sent when it arrives (before, they were not sent and the element warned): a framework's props are applied in the order written too, and `files={files} url=…` in JSX now uploads as `url=… files={files}` does.

### 3. Declarative trigger target

When auto trigger is enabled, a clickable element can point at a `<wcs-upload>` by id.

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>

<wcs-upload id="photo-upload" url="/api/upload" manual></wcs-upload>
<input id="photo-input" type="file">
<button data-uploadtarget="photo-upload">Upload</button>

<script type="module">
  const upload = document.getElementById("photo-upload");
  const input = document.getElementById("photo-input");

  input.addEventListener("change", () => {
    upload.files = input.files;
  });
</script>
```

By default, the trigger attribute is `data-uploadtarget`.

### 4. With `@wcstack/state`

```html
<script type="module" src="https://esm.run/@wcstack/upload/auto"></script>
<script type="module" src="https://esm.run/@wcstack/state/auto"></script>

<wcs-state>
  <script type="module">
    export default {
      uploadResult: null,
      uploadLoading: false,
      uploadProgress: 0,
      uploadError: null,
    };
  </script>

  <wcs-upload
    id="state-upload"
    url="/api/upload"
    manual
    data-wcs="
      value: uploadResult;
      loading: uploadLoading;
      progress: uploadProgress;
      error: uploadError
    ">
  </wcs-upload>

  <input id="state-upload-input" type="file">
  <button data-uploadtarget="state-upload">Upload</button>

  <progress max="100" data-wcs="value: uploadProgress"></progress>
  <p data-wcs="textContent: uploadLoading"></p>

  <script type="module">
    const upload = document.getElementById("state-upload");
    const input = document.getElementById("state-upload-input");

    input.addEventListener("change", () => {
      upload.files = input.files;
    });
  </script>
</wcs-state>
```

In this setup, upload becomes a bindable async node:

- the element performs the request
- async state flows back as `value`, `loading`, `progress`, `error`, `status`
- the UI binds to those paths declaratively

### 5. The file itself, to a presigned URL

A presigned URL (S3 and the storages compatible with it, Rails Active Storage's direct upload) takes the content of the file as the body, and refuses a `multipart/form-data` one, or stores its wrapping too. Since 5.1 (not released yet), `body="raw"` sends the file itself; `progress`, `error` and `abort()` are the same:

```html
<wcs-upload method="PUT" body="raw"
  data-wcs="url: uploadUrl; files: picked; progress: progress; error: uploadError">
  <wcs-upload-header name="Content-Type" data-wcs="value: contentType"></wcs-upload-header>
</wcs-upload>
```

- `Content-Type` is the `<wcs-upload-header>`'s, or the file's `type`, or `application/octet-stream` when that is empty. When the URL's signature covers `Content-Type`, the same value has to be sent.
- It sends one file. With more, nothing is sent and `error` says so: a presigned URL is for one file.
- `field-name` is not used.
- Leave out the headers your own API wants (`Authorization`, a CSRF token): the URL belongs to another origin, and its signature is the authorization.

**In a list row that moves.** A disconnect aborts the upload. Since 4.23 a move the browser makes with `moveBefore()` — a row `@wcstack/state` reorders, in Chromium 133+ and Firefox 144+ — is not a disconnect: the upload goes on. Up to 4.22 a reorder aborted it without a word (`loading` false, `status` 0, no `error`), and where the row is taken out and put back (Safari) it still does: there, do not reorder while a row uploads, or keep the `<wcs-upload>` elements in a list that does not move ([docs/timing-and-firing-contract.md §25](../../docs/timing-and-firing-contract.md), [docs/forms.md](../../docs/forms.md)).

## Public API

### Element attributes and properties

| Name | Type | Default | Description |
|---|---|---|---|
| `url` | `string` | `""` | Upload endpoint |
| `method` | `string` | `"POST"` | HTTP method |
| `field-name` | `string` | `"file"` | FormData field name |
| `body` | `"multipart" \| "raw"` | `"multipart"` | `raw` sends the content of one file as the body itself ([presigned URLs](#5-the-file-itself-to-a-presigned-url)). Any other value is `multipart`. Since 5.1 (not released yet) |
| `multiple` | `boolean` | `false` | Declarative marker only — it advertises multi-file intent but does not enforce file count (any number of files in `files` is sent regardless) |
| `max-size` | `number` | `Infinity` | Maximum allowed file size in bytes |
| `accept` | `string` | `""` | Accepted MIME types or file extensions |
| `manual` | `boolean` | `false` | Disables auto upload on `files` assignment |
| `files` | `FileList \| File[] \| null` | `null` | Files to upload |
| `trigger` | `boolean` | `false` | Write-only command surface for manual upload |
| `value` | `any` | `null` | Parsed response body or response text |
| `loading` | `boolean` | `false` | Upload state flag |
| `progress` | `number` | `0` | Upload progress from `0` to `100` |
| `error` | `any` | `null` | Validation, network, or response error |
| `status` | `number` | `0` | HTTP response status |
| `errorInfo` | `WcsIoErrorInfo \| null` | `null` | Serializable failure taxonomy (stable `code` / `phase` / `recoverable`). Additive — `error` is unchanged; `code` is `capability-missing`, `invalid-argument`, `network`, or `http-error`. An `abort()` is not a failure (no `errorInfo`) |
| `promise` | `Promise<any>` | resolved `null` | Current upload promise |

**`null` and `undefined`.** The inputs backed by an attribute (`url`, `method`, `fieldName`, `body`, `multiple`, `maxSize`, `accept`, `manual`) take `null` as "clear": the attribute is removed and the input falls back to its default. `undefined` means "no value supplied": the attribute goes back to what it was before the first write — the value written in the markup, or none. Neither is ever written as the string `"null"` / `"undefined"`. (`@wcstack/state` writes `undefined` after a value since 5.0, as React 19 does when a prop that had a value is removed; a direct assignment can too.) `files` takes both as "no files" (`null`, its initial value; `wcs-upload:files-changed` carries `null`); `trigger` ignores both.

### Methods

#### `upload()`

Starts upload with the current `files` and returns a promise.

The promise **resolves** in every terminal case and never rejects:

- success → resolves to the parsed response body (`value`)
- no files / no `url` → resolves to `null` (no-op; no request is started and no error is dispatched)
- validation failure → resolves to `null` (and dispatches `wcs-upload:error`)
- a `method`, `url` or header the browser refuses → resolves to `null` (`error`, and `errorInfo` with the code `invalid-argument`). Since 4.36; before, the call rejected and `loading` stayed `true`
- HTTP error (status >= 400) → resolves to `null` (the error object is exposed on `error` / `wcs-upload:error`)
- network error → resolves to `null` (the error is exposed on `error` / `wcs-upload:error`)
- abort → resolves to `null`

Since 5.0 the declaration says what `upload()` requires: `requires: ["url", "files"]` (`UploadCore.upload(url, files)` takes them as arguments and requires nothing) — wc-bindable's hint, a declaration for tooling. A binder still makes the call, and an upload without them is refused as before (`[wcs/command-not-ready]`).

Because `null` is also a valid resolved value, do not use the resolved value to detect failure — observe `error` / `status` (or the `wcs-upload:error` / `wcs-upload:response` events) instead. This mirrors `@wcstack/fetch`, where errors flow through state rather than promise rejection.

> Note on the headless Core: `UploadCore.upload(url, files)` is `async` and **never throws / never rejects**. A synchronously-detectable argument error (missing `url` or empty `files`) is surfaced on the `error` property as a plain `{ message }` object and dispatched as `wcs-upload:error`, and the call resolves to `null`. The Shell's `upload()` never reaches this path: it owns the `url`/file lifecycle and returns `null` for a missing `url` or missing files, treating "no destination" / "no files" as a **silent** no-op (no `error` is set, no event fired).

#### `abort()`

Aborts the current request. Loading is cleared through the request's abort path (consistent with `@wcstack/fetch`).

### `<wcs-upload-header>`

Since 4.9, a request header of the upload: place it as a child of `<wcs-upload>`, as `<wcs-fetch-header>` sits in `<wcs-fetch>`. It is read when an upload starts. (Before, `<wcs-upload>` sent no header; on 4.8, call `UploadCore` with `headers` — see [Headless API](#headless-api).)

| Attribute / property | Type | Description |
|---|---|---|
| `name` | `string` | Header name |
| `value` | `string` | Header value. Without a `value` attribute the header is not sent (an empty `value=""` is) |

`name` and `value` are also properties, reflected to the attributes (`null` removes the attribute, `undefined` restores the one in the markup), so a header can come from state — an API that wants a bearer token on every request:

```html
<wcs-upload id="receipt-upload" url="/api/receipts" manual data-wcs="value: receipt">
  <wcs-upload-header name="Authorization" data-wcs="value: authHeader"></wcs-upload-header>
</wcs-upload>
<!-- get authHeader() { return this.token ? `Bearer ${this.token}` : null; } -->
```

While `authHeader` is `null` an upload goes out with no `Authorization` header at all. The headers are read when the upload starts — a `files` assignment in automatic mode, `trigger`, `upload()` — not when the element connects, so a token that arrives later goes out with the next upload.

Do not add a `Content-Type` header unless `body="raw"`: an upload is sent as `multipart/form-data`, and a manual `Content-Type` drops the boundary the browser adds, so the server cannot read the parts. `<wcs-upload>` sends it as written and warns.

`<wcs-upload-header>` declares no `wcBindable`: it is part of `<wcs-upload>`'s markup, not an I/O node of its own (a `value:` binding writes its property).

**Defining the tags yourself.** `@wcstack/upload/auto` defines both tags. A page that defines them itself — an autoloader's wrapper module, a scoped registry — has to define `<wcs-upload-header>` too: the package exports its class, `WcsUploadHeader`, beside `WcsUpload`. An undefined `<wcs-upload-header>` is a plain element, and its header is not sent; `<wcs-upload>` then warns once (`[wcs/upload-helper-undefined]`). For the autoloader, a wrapper that imports `/auto` defines both tags at once ([autoloader README](../autoloader/README.md#loading-wcstacks-own-tags)).

## Events

| Event | `detail` | Description |
|---|---|---|
| `wcs-upload:files-changed` | `FileList \| File[] \| null` | Fired when `files` changes |
| `wcs-upload:trigger-changed` | `boolean` | Fired when `trigger` resets to `false` |
| `wcs-upload:loading-changed` | `boolean` | Fired when loading state changes |
| `wcs-upload:progress` | `number` | Fired on upload progress updates |
| `wcs-upload:error` | error object | Fired on validation, network, or HTTP error |
| `wcs-upload:response` | `{ value, status }` | Fired on successful HTTP response |

## Validation

`<wcs-upload>` validates files before sending:

- `max-size` rejects files larger than the configured byte size
- `accept` supports MIME types like `image/*`, exact MIME types like `application/pdf`, and extensions like `.pdf`

Files whose `type` is empty (the OS could not determine a MIME type) cannot be matched against MIME patterns. Such files are accepted only if `accept` contains a matching extension pattern (e.g. `.png`); if `accept` lists MIME patterns exclusively, an empty-type file is rejected because its type cannot be verified.

Validation failure dispatches `wcs-upload:error` and the request is not started.

### Error vs response on the state surface

On a successful response (status 2xx), both `value` and `status` are updated via `wcs-upload:response`. On an HTTP error (status >= 400), only `error` is updated (via `wcs-upload:error`) — **`status` is not propagated to the state surface in the error case**, because `status` is bound to the `wcs-upload:response` event, which is not dispatched for errors. The HTTP status code is still available inside the `error` object (`error.status`). This is the same trade-off as `@wcstack/fetch`: error details flow through the single `error` channel rather than splitting across response/error events.

> Reading `core.status` / `el.status` directly returns the HTTP status of the last response, including error statuses such as `413` or `500` (the getter reflects the raw XHR status). This differs from the bound `status` path (driven by `wcs-upload:response`), which stays at its previous value on an error. Code that reads the getter imperatively and code that binds to `status` therefore observe different values after an HTTP error; prefer one path consistently. This is the same structure as `@wcstack/fetch`.

### Progress on error

`progress` is only reset to `0` at the start of each upload and set to `100` on success. On an HTTP, network, or abort error, **`progress` is intentionally left at its last value** (e.g. `70`) so the UI can show where the transfer stopped. A server that refuses the upload after reading it (`413 Payload Too Large`, say) leaves `progress` at `100`: the whole body was sent. Use `error` / `loading` (not `progress`) to detect failure, and reset or hide the progress indicator from your UI in response to `wcs-upload:error` if you do not want a stale value displayed. A subsequent `upload()` resets `progress` back to `0`.

## CSS styling with `:state()`

`<wcs-upload>` reflects two boolean output states onto its
[`ElementInternals` `CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet),
so you can style it directly from CSS with the `:state()` pseudo-class — no
`data-wcs` binding or extra class toggling required.

| State | On when |
|-------|---------|
| `loading` | `wcs-upload:loading-changed` fires with `true` (cleared on `false`) |
| `error` | `wcs-upload:error` fires with a non-`null` detail (cleared on `null`) |

`progress` is not reflected (continuous values are excluded from `:state()` reflection).

```css
wcs-upload:state(loading) ~ .spinner { display: block; }
wcs-upload:state(loading) ~ .spinner { display: none; } /* default */

form:has(wcs-upload:state(error)) .banner { display: block; }
```

Unlike attributes or classes, `:state()` cannot be written from outside the
element, so there is no risk of confusing this output state with an input.

**Browser support** (`:state(x)` syntax): Chrome/Edge 125+, Safari 17.4+,
Firefox 126+. In older browsers the states are simply never set — `:state()`
selectors never match, but `<wcs-upload>` itself keeps working normally
(graceful degradation, never-throw).

**SSR**: `:state()` cannot be serialized into HTML, so server-rendered markup
never carries these states on first paint (`@wcstack/server` is unaffected).
If you need to style the pre-hydration gap, pair your rule with
`wcs-upload:not(:defined)` instead.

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
  <wcs-upload url="/api/upload" debug-states></wcs-upload>
  ```

**Write your CSS against `:state()`, not `data-wcs-state-*`.** The mirrored
attributes exist purely to make state changes visible while debugging with
DevTools open; they are not a supported styling hook.

## wc-bindable-protocol

Both `UploadCore` and `<wcs-upload>` declare `wc-bindable-protocol` compliance, making them interoperable with any framework or component that supports the protocol.

The declaration follows the full wc-bindable interface model — three independent surfaces:

- **`properties`** — observable outputs that `bind()` subscribes to (`value`, `loading`, `progress`, `error`, `status`, and the Shell's `trigger` / `files`)
- **`inputs`** — the settable surface (`url`, `method`, `fieldName`, …); declarative metadata that tooling, codegen, and remote proxying read
- **`commands`** — invocable methods (`upload`, `abort`); a binding system such as `@wcstack/state` can invoke them by name

Per the protocol, only `properties` is interpreted by core `bind()`; `inputs` / `commands` (and the `attribute` / `async` hints) are descriptive. They do **not** create implicit two-way data flow.

### Core (`UploadCore`)

`UploadCore` declares the bindable async state that any runtime can subscribe to, plus its portable input/command surface:

```typescript
static wcBindable = {
  protocol: "wc-bindable",
  version: 1,
  properties: [
    { name: "value",    event: "wcs-upload:response",
      getter: (e) => e.detail.value },
    { name: "loading",  event: "wcs-upload:loading-changed" },
    { name: "progress", event: "wcs-upload:progress" },
    { name: "error",    event: "wcs-upload:error" },
    { name: "status",   event: "wcs-upload:response",
      getter: (e) => e.detail.status },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
    { name: "fieldName" },
    { name: "body" },
  ],
  commands: [
    { name: "upload", async: true },
    { name: "abort" },
  ],
};
```

Headless consumers call `core.upload(url, files)` directly — no `trigger` needed.

### Shell (`<wcs-upload>`)

The Shell extends the Core declaration with the `trigger` / `files` outputs and the DOM-driven input surface; `commands` (`upload` / `abort`) are inherited unchanged:

```typescript
static wcBindable = {
  ...UploadCore.wcBindable,
  properties: [
    ...UploadCore.wcBindable.properties,
    { name: "trigger", event: "wcs-upload:trigger-changed" },
    { name: "files",   event: "wcs-upload:files-changed" },
  ],
  inputs: [
    { name: "url" },
    { name: "method" },
    { name: "fieldName" },
    { name: "body" },
    { name: "multiple" },
    { name: "maxSize" },
    { name: "accept" },
    { name: "manual" },
    { name: "files" },
    { name: "trigger" },
  ],
};
```

The Shell's inputs intentionally carry no `attribute` hint: each attribute-backed setter (`url`, `method`, `fieldName`, `body`, `multiple`, `maxSize`, `accept`, `manual`) already reflects to its attribute, so a binding system that mirrors `inputs[].attribute` would set the attribute twice.

This makes the element consumable from any wc-bindable-aware system, including `@wcstack/state`.

## Headless API

If you do not need the custom element shell, you can use `UploadCore` directly:

```ts
import { UploadCore } from "@wcstack/upload";

const core = new UploadCore();
const result = await core.upload("/api/upload", files, {
  method: "PUT",
  fieldName: "attachment",
  headers: {
    Authorization: "Bearer token",
  },
});
```

`UploadCore` exposes the same async state as properties and dispatches the same events.

The structural Core surface is normative across wcstack IO nodes ([async-io-node-guidelines §3.9](../../docs/async-io-node-guidelines.md)); to bind it into signals with no element at all, see [@wcstack/signals — Binding a Core directly](../signals/README.md#binding-a-core-directly-no-element).

## Manual bootstrap

```ts
import { bootstrapUpload } from "@wcstack/upload";

bootstrapUpload({
  autoTrigger: true,
  triggerAttribute: "data-uploadtarget",
  tagNames: {
    upload: "wcs-upload",
    uploadHeader: "wcs-upload-header",
  },
});
```

Use this when you want to customize the tag name or trigger attribute instead of relying on `@wcstack/upload/auto`. `tagNames.uploadHeader` names `<wcs-upload-header>` (since 4.9; 4.8 refuses the key).

`bootstrapUpload()` throws on an option it does not have, on a value whose type differs from the option's default (`null`, or an array where an object is expected, included), and on a `tagNames` key it does not define or a tag name that is not a string. It checks every option before applying any, so nothing is applied when it throws. An option whose value is `undefined` is skipped.