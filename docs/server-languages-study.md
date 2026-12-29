# Study: wcstack with Laravel (PHP, Go and Rust)
<!-- doc-status: proposal — not built or not decided; do not write code as if it were -->

[日本語](./server-languages-study.ja.md)

- **Status**: a record of what was tried on 2026-12-29, on 5.3.0. It is decided that a file for the drawing will be shipped; the rest is open.
- **What it covers**: Laravel for PHP, and the official [Laravel Go and Laravel Rust](https://laravel.com/docs) that Laravel released in December 2026 (both in beta, 0.7.0).
- **In one line**: all three work with wcstack as it is. They can also put a list on the first screen without writing its rows twice, and without Node. The server's types can be used to check the pages.
- **Related**: the basics for Laravel are in [its guide](./server-frameworks/laravel.md); the same question for Rails is in [the Rails study](./rails-integration-study.md).

## 1. What was tried

[The order app of the examples](../examples/server-frameworks/README.md) was written in Laravel Go and in Laravel Rust too. A new application of either starts with Inertia and React; here the HTML comes from views. `order.js`, `orders.js` and `style.css` are the same files, not one character changed. Then the order list was drawn in three ways in each of the three Laravels.

| Way | What draws the rows | Where a row is written | Rows before the script arrives |
|---|---|---|---|
| Browser | wcstack | The view | 0 |
| [`markup-1`](./server-markup-format.md) | Laravel's views | The view and the row (one partial for both) | 3 |
| JS engine | `@wcstack/server-lite`, running inside the app | The view only | 3 |

The examples' 9 e2e tests were run over the 9 combinations. All 81 passed, in Chromium. In every Laravel, wcstack took over the rows the server drew as the same elements, with no warning.

## 2. What to watch for

The three have three template languages, so what works in Blade cannot be copied as it is.

| | PHP | Go | Rust |
|---|---|---|---|
| Views | Blade | Go's `html/template` | MiniJinja |
| Embedding the JSON | `@json($seed)` | `{{.Seed}}` | `{{ seed\|tojson }}` |
| The marks of `markup-1` (comments) | Written as they are | **Removed** | Written as they are |
| The CSRF token | `{{ csrf_token() }}` | `{{csrfToken}}` | `{{ csrf_token() }}` |
| When the token does not match | 419 | 403 | 403 |

### All three

- **Pass the CSRF token in `<wcs-fetch-header name="X-CSRF-TOKEN">`, as the PHP guide does.** Laravel Go and Laravel Rust let a request with `Sec-Fetch-Site: same-origin` through without a token, but their documentation says browsers do not send that header over plain HTTP. With the token, both cases work.
- **Pass `Accept: application/json` too.** A failed validation then answers with 422 and JSON instead of a redirect.

### Laravel Go

- **HTML comments written in a view are removed.** The marks of `markup-1` are comments, so they never reach the output. Add a function to `ViewFuncs` in `bootstrap/app.go` and write them as values:

  ```go
  "mark": func(name string) template.HTML { return template.HTML("<!--" + name + "-->") },
  ```
  ```html
  {{mark "wcs-rows"}}{{range .Rows}}{{mark "wcs-row"}}{{template "row" .}}{{end}}{{mark "wcs-end"}}
  ```
- **Inside `<script type="application/json">`, write the value itself, without `json`.** `json` is for attributes; inside a `<script>` it gives a quoted string.
- **An empty list becomes `null`.** That is the JSON of a nil slice, and `this["page.orders"].length` fails on it. Start from `[]Order{}`.
- **Name the JSON keys with struct tags.** Without them they start with a capital, as `Name`.

### Laravel Rust

- **Inside `<script type="application/json">`, use `tojson`, not `js`.** `js` is for JavaScript and writes the expression ``JSON.parse(`…`)``. That is not JSON, so the state stays empty and no subtotal appears. `tojson` escapes `<` as well, so it is safe.
- **A value that was not passed is a 500.** For `markup-1`, give the empty row inside `for:` every value, as `{'id': '', 'name': '', 'total': 0}`.
- **The views are not in the executable.** Deploy `resources/` with it. In Laravel Go they are.

### Laravel (PHP)

- [The guide](./server-frameworks/laravel.md) works as it is. `markup-1` can be written with Blade's `@include`.
- Drawing inside PHP goes through FFI. PHP on the web does not allow it by default (`ffi.enable=preload`), and some hosts may not either.

## 3. Rows written once, drawn without Node

The state files are JavaScript, so leaving the rows' computations to them takes a JS engine. `@wcstack/server-lite` was bundled into one file (420 KB, 127 KB gzipped) and run in one. [The prototype](./research/server-languages/).

| | JS engine | How it is built in |
|---|---|---|
| Laravel Rust | QuickJS (`rquickjs`) | A crate. The executable of the whole app is 28 MB |
| Laravel Go | goja (written in Go only) | A module. No C compiler; the executable of the whole app is 57 MB |
| Laravel (PHP) | QuickJS | A shared library made in Rust (2 MB), called through FFI |

In Go, QuickJS as wasm (`qjs`) worked too. It is about as fast as goja, and takes about 0.8 s to start.

### Speed

Drawing the list once, in milliseconds. For QuickJS the data differed each time; for Node and goja it was the same.

| Rows | Node (V8) beside the app | QuickJS (Rust) | goja (Go) |
|---|---|---|---|
| 3 | 0.6 | 0.9 | 2.1 |
| 100 | 1.4 | 8.4 | 17 |
| 1,000 | 9.3 | 73 | 156 |

The Node figures include the HTTP round trip. The engine starts once: about 40 ms for QuickJS, about 120 ms for goja.

The whole page with 10 orders (median, in milliseconds), and pages per second with 8 requests at a time:

| | The browser draws | `markup-1` | JS engine |
|---|---|---|---|
| Laravel Go | 1.2 / 3,016 | 1.3 / 2,297 | 4.2 / 351 |
| Laravel Rust | 1.7 / 2,701 | 1.8 / 2,554 | 3.6 / 762 |
| Laravel (PHP) | 5.8 / 186 | 6.1 / 183 | 7.7 / 148 |

All were measured with production settings. Go and Rust kept the session in files. PHP ran on its built-in server, which is one process, so its pages per second cannot be compared with the other two.

**For some tens of rows the JS engine is enough. For lists past a few hundred, and for busy Go or Rust pages, `markup-1` fits better.** On PHP the page itself takes about 6 ms, so the difference is small.

Under php-fpm, the first page of each process took 51 to 70 ms and the later ones 1.1 to 1.6 ms (3 rows).

### Three conditions

A file made for this has to meet these. Since 5.4 (not released yet), `@wcstack/server-lite` has one that does ([how to use it](../packages/server-lite/README.md#without-node)).

1. **Take the template and the data apart.** Today `renderToString()` takes one HTML text with the data in it. Other data is another text, so nothing read from it can be reused. With the two apart, QuickJS went from 243 ms to 73 ms for 1,000 rows, and from 8.6 ms to 0.9 ms for 3. In Node, server-lite takes 6.4 ms for 1,000 rows when the HTML is the same, and 12.1 ms when the data differs. Memory stays flat too: 10 MB after 3,000 renders.
2. **Do not expect `Intl`.** Neither QuickJS nor goja has it. Left alone, `locale` writes no separators in QuickJS and nothing at all in goja. The prototype writes numbers itself for English, Japanese and the others that group by three with a comma, and fails for other languages and for dates.
3. **Return a binding's failure to the caller.** Today, when a filter fails, the renderer prints it with `console.error`, leaves the place empty and returns the HTML. Only the server's log tells. The prototype returns it as a failure, and the app sends the original page for the browser to draw.

## 4. Sharing types

**The server's types can be written once, and mistakes in the bindings and in the state's code found before anything runs.** wcstack needs nothing new: today's `@wcstack/typescript` and `@wcstack/lint` do it. This was tried on the order list.

```text
server types → TypeScript types → JSDoc in the state file → wcstack.manifest.json → the HTML is checked
              a generator                                  wcs-schema              wcs-validate
```

### Writing out the server's types

The documentation of Laravel Go and Laravel Rust 0.7.0 has no way to write TypeScript types. Use a tool of the language. These three were tried:

| | Tool tried | Where the types come from | Watch for |
|---|---|---|---|
| PHP | `spatie/laravel-typescript-transformer` 3.4.0 | Classes with `#[TypeScript]` | Give the page an object of that class. If it gets an array, nothing notices when the two differ |
| Go | `tygo` 0.2.21 | Structs and their `json` tags | An embedded struct becomes a nested type, unlike its JSON. `omitempty` becomes `?` |
| Rust | `ts-rs` 12 | Structs with `#[derive(TS)]` | `u64` becomes `bigint` and is left out of the check. Add `#[ts(type = "number")]` |

There is also Laravel's own Wayfinder for PHP, whose beta writes types for models and validation rules too, and two made by individuals: `laravel-rust-typegen` for Laravel Rust and `laravel-go-typescript-transformer` for Laravel Go. These three were not run.

### Putting them on the state file

No build is needed. The types are in JSDoc, and nothing is loaded at run time.

```js
const defineState = /** @type {typeof import("@wcstack/state/define").defineState} */ ((state) => state);

export default defineState({
  /** What the server puts under `page`. @type {import("../gen/app").OrdersPage} */
  page: /** @type {any} */ (undefined),

  /** @returns {string} */
  get "page.orders.*.action"() {
    return this["page.orders.*.collected"] ? "Mark as waiting" : "Mark as collected";
  },
});
```

`page` stays `undefined` here: `<wcs-state mount="page">` fills it.

### Checking

```bash
npx tsc --noEmit                                    # the state's code
npx wcs-schema check public/orders.js               # the server's types changed and the manifest is old
npx wcs-validate --strict --root=site site/*.html   # the bindings (the HTML the server returned)
```

| Mistake | What found it |
|---|---|
| A misspelled binding (`.sumary`) | An error of `wcs-validate`, on a page with an empty list too |
| `summary` renamed on the server | `wcs-schema check` exits with 1. Once the manifest is written again, the binding is an error |
| A misspelled path in the state's code (`this["page.orders.*.colected"]`) | An error of `tsc` |

Without a manifest, a page with an empty list gets a warning on the correct bindings too, and a misspelled one looks the same. The typed `orders.js` passed the 81 e2e tests of the 3 Laravels × 3 ways of drawing.

### What to watch for

- **Run `tsc` first, and read the warnings of `wcs-schema`.** When the file of the types is not found, `page` accepts anything and the check passes. Up to 5.3 `wcs-schema` did not say so; since 5.4 (not released yet) it warns.
- **Up to 5.3, remove `stateSource` from the manifest to check a template itself, such as a Blade file.** `src="{{ asset('orders.js') }}"` could not be compared with it, so the manifest did not apply, and only an info said that the page was not checked. Since 5.4 (not released yet) the name written there is compared, and `stateSource` can stay. A path the template builds, with a row number for example, is an error, so checking the HTML the server returned is the reliable way.
- **Write `@returns` on a getter that reads `this`.** Without it the type is `any`, and a misspelling inside is not found.
- **A path put together at run time has no type.** `` state[`page.orders.${row}.collected`] `` is an error under `strict`. Write `state.$resolve("page.orders.*.collected", [row], value)`.
- Paths given to `$getAll`, and what `<wcs-fetch>` answers (`event.detail`), are not checked.

## 5. What to decide next

In the order recommended.

1. **Add a file to `server-lite` that runs outside Node.** The author chose this on 2026-12-29, answering the same question of the Rails study. It should meet the conditions in 3.
2. **Guides for Laravel Go and Laravel Rust.** The author chose them on 2026-12-29, and they are there ([Go](./server-frameworks/laravel-go.md), [Rust](./server-frameworks/laravel-rust.md)). Both are in beta: look at the guides again when the stable releases are out.
3. **A package for Laravel on PHP.** Not urgent, as FFI is not available everywhere. For now, use `markup-1` or Node beside the app.

## 6. Not checked

- Firefox and Safari, and use with Turbo or Livewire
- wcstack inside an Inertia page, an app with a database, and the dialog of `laravel new` (the starter came from the published modules)
- PHP that stays resident, as FrankenPHP; V8 built into Go or Rust
- Stopping state code that never ends: the prototype has no time limit
- Running `<wcs-fetch>` and `<wcs-router>` on the server: the prototype has no network, and the app passes the data

Measured on one Linux machine with 4 cores, not otherwise idle. Laravel Go 0.7.0, Laravel Rust 0.7.0, Go 1.27.5, Rust 1.100, PHP 8.3.6, goja as of 2026-12-28, rquickjs 0.15.
